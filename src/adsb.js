import { readFileSync } from "node:fs";
import { createScheduleLookup, jfkDate, jfkDepartures } from "./schedules.js";
// Public aircraft observations. A callsign can be reused, so rooms also pin the aircraft and UTC day.
const base = "https://api.adsb.lol/v2";
const operators = JSON.parse(readFileSync(new URL("./airline-codes.json", import.meta.url), "utf8"));
const airlineByCallsign = new Map(Object.entries(operators).map(([airline, callsign]) => [callsign, airline]));
const MAX_POSITION_AGE = 3 * 60_000;
// Receiver observations use UTC dates, even when the airport is on a different local day.
const utcDay = () => new Date().toISOString().slice(0, 10);
// A missing instrument reading stays null. Zero is a real reading, for example when the aircraft is stopped.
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

// Turn one downloaded aircraft report into a flight with a map position. Return null to skip an unusable report.
function readAircraft(row, reportTime) {
  // The receiver may pad a radio callsign with spaces. Clean it before matching it to a flight.
  const ident = (row.flight || "").trim().toUpperCase();
  // Expect a three-letter airline callsign followed by digits (optionally a letter), and a six-digit hexadecimal aircraft address.
  if (!/^[A-Z]{3}\d{1,4}[A-Z]?$/.test(ident) || !/^[0-9a-f]{6}$/.test(row.hex)) return null;
  // Latitude runs from -90 to 90 and longitude from -180 to 180. Both are needed to place a marker.
  if (number(row.lat) === null || Math.abs(row.lat) > 90) return null;
  if (number(row.lon) === null || Math.abs(row.lon) > 180) return null;
  if (number(row.seen_pos) === null || row.seen_pos < 0) return null;

  // seen_pos is seconds since the last position. Subtract it from the feed timestamp in milliseconds.
  const time = reportTime - row.seen_pos * 1000;
  const age = Date.now() - time;
  // Skip positions older than three minutes and timestamps more than 15 seconds ahead of our clock.
  if (age > MAX_POSITION_AGE || age < -15_000) return null;
  const timestamp = new Date(time).toISOString();
  const flightDate = timestamp.slice(0, 10);
  // The altitude field can be the word "ground", a number in feet, or missing. Use it to choose the status label.
  const altitude = number(row.alt_baro);
  let status = "In coverage";
  if (row.alt_baro === "ground") status = "On ground";
  else if (altitude !== null) status = "Airborne";

  return {
    flightNumber: ident,
    flightDate,
    // Pin this observation to a day and a specific aircraft because an airline can reuse a callsign.
    providerFlightId: `adsb:${flightDate}:${ident}:${row.hex}`,
    airlineStatus: status,
    // A receiver reports where the plane is. Its destination and arrival time come from a separate schedule lookup.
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

// Only attach a receiver position when the schedule identifies the aircraft and says its flight is active.
function canTrack(flight) {
  return flight.registration && ["Departed", "En Route", "Airborne", "Active"].includes(flight.airlineStatus);
}

// Set up the public flight source used by Explore and by shared room refreshes.
export function adsbProvider(fetchImpl, ProviderError) {
  const lookup = createScheduleLookup(fetchImpl);
  let nearbyCache;
  let suggestionsRequest;
  const lastPositions = new Map();
  // Download a batch of receiver reports, discard unusable rows and remember the newest position for each aircraft.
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
    // Convert each raw aircraft row. filter(Boolean) drops the nulls returned for unusable positions.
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
  // Let callers looking for the same callsign share one position request while it is running.
  function fixes(ident) {
    if (!pendingFixes.has(ident)) {
      pendingFixes.set(ident, fetchFixes(ident).finally(() => pendingFixes.delete(ident)));
    }
    return pendingFixes.get(ident);
  }
  // Look in memory for positions reported under this callsign within the last three minutes.
  function recentPositions(callsign) {
    const cutoff = Date.now() - MAX_POSITION_AGE;
    return [...lastPositions.values()].filter(flight =>
      flight.flightNumber === callsign && Date.parse(flight.position.timestamp) >= cutoff
    );
  }

  // Ask the receiver for this callsign. If the request fails, use a recent position we already received.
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

  // Look up the ticket schedule and attach a matching aircraft position when available.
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

  // Pick up to six distinct airline callsigns seen near JFK today, starting with the fastest aircraft.
  async function nearbyCallsigns() {
    const rows = await observations("/lat/40.64/lon/-73.78/dist/35");
    const eligible = rows.filter(f => airlineByCallsign.has(f.flightNumber.slice(0, 3)) && f.flightDate === utcDay())
      .sort((a, b) => (b.position.groundspeedKnots ?? 0) - (a.position.groundspeedKnots ?? 0));
    return [...new Set(eligible.map(f => f.flightNumber))].slice(0, 6);
  }
  // Use whichever returns usable suggestions first: nearby aircraft or the JFK departure board.
  async function loadSuggestions() {
    const now = Date.now();
    const date = jfkDate(now);
    // Attach the source, flight date and expiry time so the browser can label a suggestion correctly.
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
    // Reuse suggestions until they expire and share a pending refresh between visitors.
    async nearby() {
      if (nearbyCache?.expires > Date.now()) return nearbyCache;
      if (!suggestionsRequest) suggestionsRequest = loadSuggestions().finally(() => { suggestionsRequest = null; });
      return suggestionsRequest;
    },
    // Reload the specific flight selected for a room, using its provider ID to distinguish repeated flight numbers.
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
