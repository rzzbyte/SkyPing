import { readFileSync } from "node:fs";
import { createScheduleLookup, jfkDate, jfkDepartures } from "./schedules.js";
// Public aircraft observations. A callsign can be reused, so rooms also pin the aircraft and UTC day.
const base = "https://api.adsb.lol/v2";
const operators = JSON.parse(readFileSync(new URL("./airline-codes.json", import.meta.url), "utf8"));
const airlineByCallsign = new Map(Object.entries(operators).map(([airline, callsign]) => [callsign, airline]));
const MAX_POSITION_AGE = 3 * 60_000;
const utcDay = () => new Date().toISOString().slice(0, 10);
const number = value => typeof value === "number" && Number.isFinite(value) ? value : null;

// Tickets use airline codes (WN4918). Receivers use radio callsigns (SWA4918).
function flightNumbers(value) {
  const compact = value.toUpperCase().replace(/[\s-]/g, "");
  const parts = /^([A-Z]{3}|[A-Z0-9]{2})(\d{1,4})([A-Z]?)$/.exec(compact);
  if (!parts) return null;

  const [, prefix, digits, suffix] = parts;
  const airline = airlineByCallsign.get(prefix) || prefix;
  const radioPrefix = operators[airline] || prefix;
  const radioDigits = prefix.length === 3 ? digits : Number(digits);
  return {
    ticket: airline + Number(digits) + suffix,
    callsign: radioPrefix + radioDigits + suffix
  };
}

function readAircraft(row, reportTime) {
  const ident = (row.flight || "").trim().toUpperCase();
  if (!/^[A-Z]{3}\d{1,4}[A-Z]?$/.test(ident) || !/^[0-9a-f]{6}$/.test(row.hex)) return null;
  if (number(row.lat) === null || Math.abs(row.lat) > 90) return null;
  if (number(row.lon) === null || Math.abs(row.lon) > 180) return null;
  if (number(row.seen_pos) === null || row.seen_pos < 0) return null;

  const time = reportTime - row.seen_pos * 1000;
  const age = Date.now() - time;
  if (age > MAX_POSITION_AGE || age < -15_000) return null;
  const timestamp = new Date(time).toISOString();
  const flightDate = timestamp.slice(0, 10);
  const altitude = number(row.alt_baro);
  let status = "In coverage";
  if (row.alt_baro === "ground") status = "On ground";
  else if (altitude !== null) status = "Airborne";

  return {
    flightNumber: ident,
    flightDate,
    providerFlightId: `adsb:${flightDate}:${ident}:${row.hex}`,
    airlineStatus: status,
    arrival: null,
    departureTime: null,
    origin: {},
    destination: {},
    aircraftType: row.t || null,
    registration: row.r || null,
    position: {
      latitude: row.lat,
      longitude: row.lon,
      timestamp,
      groundspeedKnots: number(row.gs),
      altitudeHundredsOfFeet: altitude === null ? null : altitude / 100,
      heading: number(row.track)
    }
  };
}

function canTrack(flight) {
  return flight.registration && ["Departed", "En Route", "Airborne", "Active"].includes(flight.airlineStatus);
}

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
    const flights = report.ac.map(row => readAircraft(row, report.now)).filter(Boolean);
    const cutoff = Date.now() - MAX_POSITION_AGE;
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
  function recentPositions(callsign) {
    const cutoff = Date.now() - MAX_POSITION_AGE;
    return [...lastPositions.values()].filter(flight =>
      flight.flightNumber === callsign && Date.parse(flight.position.timestamp) >= cutoff
    );
  }

  async function fetchFixes(callsign) {
    try {
      const flights = await observations("/callsign/" + encodeURIComponent(callsign));
      return flights.filter(flight => flight.flightNumber === callsign);
    } catch (error) {
      const recent = recentPositions(callsign);
      if (recent.length) return recent;
      throw error;
    }
  }

  async function searchFlights(value, date, selectedId) {
    const numbers = flightNumbers(value);
    if (!numbers) return [];
    const today = utcDay();
    const nearToday = Math.abs(Date.parse(date) - Date.parse(today)) <= 86_400_000;
    const checkRadar = nearToday && /^[A-Z]{3}\d/.test(numbers.callsign);

    // Look up schedules and positions in parallel. A null result means a source failed.
    const scheduleRequest = lookup(numbers.ticket, date, selectedId).catch(() => null);
    const radarRequest = checkRadar ? fixes(numbers.callsign).catch(() => null) : [];
    const schedule = await scheduleRequest;
    if (schedule?.length) {
      if (checkRadar && schedule.some(canTrack)) {
        // An active flight gets a short chance to pick up its position before we show it.
        await Promise.race([radarRequest, new Promise(resolve => setTimeout(resolve, 250))]);
      }
      const observations = recentPositions(numbers.callsign);
      return schedule.map(flight => {
        // The same flight number can serve multiple legs. Match the actual aircraft.
        const aircraft = observations.find(row => row.registration === flight.registration);
        const position = canTrack(flight) && aircraft ? aircraft.position : null;
        return { ...flight, position };
      });
    }

    const observed = await radarRequest;
    if (!selectedId && date === today && observed?.length) {
      return observed.filter(flight => flight.flightDate === date);
    }
    if (schedule === null) throw new ProviderError("The flight schedule could not be reached. Please try again.");
    if (observed === null) throw new ProviderError("No scheduled match was found and the aircraft position feed is unavailable.");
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
    const date = jfkDate(now);
    async function board(source, request, ttl, flightDate) {
      const data = await request;
      if (!data.length) throw new Error("No suggestions");
      return { data, source, date: flightDate, asOf: new Date(now).toISOString(), expires: now + ttl };
    }
    try {
      const result = await Promise.any([
        board("receiver", nearbyCallsigns(), 30_000, utcDay()),
        board("departures", jfkDepartures(fetchImpl, date), 120_000, date)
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
