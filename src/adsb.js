import { readFileSync } from "node:fs";
import { createScheduleLookup, jfkDepartures } from "./schedules.js";
// Public aircraft observations. A callsign can be reused, so rooms also pin the aircraft and UTC day.
const base = "https://api.adsb.lol/v2";
const operators = JSON.parse(readFileSync(new URL("./airline-codes.json", import.meta.url), "utf8"));
const airlineByCallsign = new Map(Object.entries(operators).map(([airline, callsign]) => [callsign, airline]));
const utcDay = () => new Date().toISOString().slice(0, 10);
const number = value => typeof value === "number" && Number.isFinite(value) ? value : null;

export function adsbProvider(fetchImpl, ProviderError) {
  const lookup = createScheduleLookup(fetchImpl);
  let nearbyCache;
  let suggestionsRequest;
  const lastPositions = new Map();
  async function observations(path) {
    let report;
    try {
      const response = await fetchImpl(base + path, { signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
      if (response.status === 429) throw new ProviderError("The live feed is busy. Try again shortly.", 429);
      if (!response.ok) throw Error();
      report = await response.json();
      if (!Array.isArray(report.ac) || number(report.now) === null) throw Error();
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError("The ADS-B receiver feed is unavailable. Try again shortly.");
    }
    const flights = report.ac.flatMap(row => {
      const ident = (row.flight || "").trim().toUpperCase();
      if (!/^[A-Z]{3}\d{1,4}[A-Z]?$/.test(ident) || !/^[0-9a-f]{6}$/.test(row.hex)) return [];
      if (number(row.lat) === null || Math.abs(row.lat) > 90 || number(row.lon) === null || Math.abs(row.lon) > 180) return [];
      if (number(row.seen_pos) === null || row.seen_pos < 0) return [];
      const time = report.now - row.seen_pos * 1000;
      if (Date.now() - time > 180000 || time > Date.now() + 15000) return [];
      const timestamp = new Date(time).toISOString();
      const flightDate = timestamp.slice(0, 10);
      const ground = row.alt_baro === "ground";
      return [{
        flightNumber: ident, flightDate, providerFlightId: `adsb:${flightDate}:${ident}:${row.hex}`,
        airlineStatus: ground ? "On ground" : number(row.alt_baro) === null ? "In coverage" : "Airborne",
        arrival: null, departureTime: null, origin: {}, destination: {}, aircraftType: row.t || null, registration: row.r || null,
        position: { latitude: row.lat, longitude: row.lon, timestamp, groundspeedKnots: number(row.gs),
          altitudeHundredsOfFeet: number(row.alt_baro) === null ? null : row.alt_baro / 100,
          heading: number(row.track) }
      }];
    });
    const cutoff = Date.now() - 180000;
    for (const [id, previous] of lastPositions) {
      if (Date.parse(previous.position.timestamp) < cutoff) lastPositions.delete(id);
    }
    for (const flight of flights) {
      const previous = lastPositions.get(flight.providerFlightId);
      if (!previous || flight.position.timestamp > previous.position.timestamp) {
        lastPositions.set(flight.providerFlightId, flight);
      }
    }
    return flights;
  }
  const pendingFixes = new Map();
  function fixes(ident) {
    if (!pendingFixes.has(ident)) {
      pendingFixes.set(ident, fetchFixes(ident).finally(() => pendingFixes.delete(ident)));
    }
    return pendingFixes.get(ident);
  }
  async function fetchFixes(ident) {
    try {
      return (await observations("/callsign/" + encodeURIComponent(ident))).filter(f => f.flightNumber === ident);
    } catch (error) {
      const cutoff = Date.now() - 180000;
      const recent = [...lastPositions.values()].filter(f => f.flightNumber === ident && Date.parse(f.position.timestamp) >= cutoff);
      if (recent.length) return recent;
      throw error;
    }
  }
  async function searchFlights(value, date, selectedId) {
    const compact = value.toUpperCase().replace(/[\s-]/g, "");
    const parts = /^([A-Z]{3}|[A-Z0-9]{2})(\d{1,4})([A-Z]?)$/.exec(compact);
    if (!parts) return [];
    const [, prefix, digits, suffix] = parts;
    const airline = airlineByCallsign.get(prefix) || prefix;
    const airlineNumber = airline + Number(digits) + suffix;
    const callsign = (operators[airline] || prefix) + (prefix.length === 3 ? digits : Number(digits)) + suffix;
    const today = utcDay();
    const nearToday = Math.abs(Date.parse(date) - Date.parse(today)) <= 86400000;
    const hasCallsign = /^[A-Z]{3}\d/.test(callsign);
    // Start both requests, but only require radar when no dated schedule exists.
    const [scheduleRequest, radarRequest] = [
      Promise.allSettled([lookup(airlineNumber, date, selectedId)]).then(([result]) => result),
      Promise.allSettled([nearToday && hasCallsign ? fixes(callsign) : []]).then(([result]) => result)
    ];
    const schedule = await scheduleRequest;
    if (schedule.status === "fulfilled" && schedule.value.length) {
      const isActive = f => ["Departed", "En Route", "Airborne", "Active"].includes(f.airlineStatus);
      if (nearToday && hasCallsign && schedule.value.some(f => isActive(f) && f.registration)) {
        await Promise.race([radarRequest, new Promise(resolve => setTimeout(resolve, 250))]);
      }
      const fresh = [...lastPositions.values()].filter(f => f.flightNumber === callsign &&
        Date.now() - Date.parse(f.position.timestamp) <= 180000);
      return schedule.value.map(f => {
        const fix = isActive(f) && f.registration && fresh.find(o => o.registration === f.registration);
        return { ...f, position: fix?.position || null };
      });
    }
    const radar = await radarRequest;
    const observed = radar.status === "fulfilled" ? radar.value : [];
    if (!selectedId && date === today && observed.length) return observed.filter(f => f.flightDate === date);
    if (schedule.status === "rejected") throw new ProviderError("The flight schedule could not be reached. Please try again.");
    if (radar.status === "rejected") throw new ProviderError("No scheduled match was found and the aircraft position feed is unavailable.");
    return [];
  }
  async function nearbyCallsigns() {
    const rows = await observations("/lat/40.64/lon/-73.78/dist/35");
    const eligible = rows.filter(f => airlineByCallsign.has(f.flightNumber.slice(0, 3)) && f.flightDate === utcDay())
      .sort((a, b) => (b.position.groundspeedKnots ?? 0) - (a.position.groundspeedKnots ?? 0));
    return [...new Set(eligible.map(f => f.flightNumber))].slice(0, 6);
  }
  async function loadSuggestions() {
    const now = Date.now();
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    async function board(source, lookup, ttl, flightDate) {
      const data = await lookup(fetchImpl);
      if (!data.length) throw new Error("No suggestions");
      return { data, source, date: flightDate, asOf: new Date(now).toISOString(), expires: now + ttl };
    }
    try {
      const result = await Promise.any([
        board("receiver", nearbyCallsigns, 30000, utcDay()),
        board("departures", jfkDepartures, 120000, date)
      ]);
      nearbyCache = result;
      return result;
    } catch {
      if (nearbyCache && now - Date.parse(nearbyCache.asOf) < 30 * 60000) return { ...nearbyCache, stale: true };
      return { data: [], source: "departures", date };
    }
  }
  return {
    mode: "adsb", searchFlights,
    async nearby() {
      if (nearbyCache?.expires > Date.now()) return nearbyCache;
      if (!suggestionsRequest) suggestionsRequest = loadSuggestions().finally(() => { suggestionsRequest = null; });
      return suggestionsRequest;
    },
    async getFlight(id, snapshot) {
      const scheduled = /^schedule:(\d{4}-\d{2}-\d{2}):([A-Z0-9]{2}\d{1,4}):(\d+)$/.exec(id);
      if (scheduled) {
        if (snapshot.flightDate !== scheduled[1]) throw new ProviderError("Selected flight date changed.", 400);
        const [flight] = await searchFlights(scheduled[2], scheduled[1], scheduled[3]);
        if (!flight) throw new ProviderError("The selected scheduled flight is unavailable.", 404);
        return flight;
      }
      const parts = /^adsb:(\d{4}-\d{2}-\d{2}):([A-Z]{3}\d{1,4}[A-Z]?):([0-9a-f]{6})$/.exec(id);
      if (!parts || parts[1] !== utcDay() || snapshot.flightDate !== parts[1]) throw new ProviderError("This tracking session has ended.", 404);
      const flight = (await fixes(parts[2])).find(f => f.providerFlightId === id);
      if (!flight) throw new ProviderError("No recent receiver position is available for this aircraft.", 404);
      return flight;
    }
  };
}
