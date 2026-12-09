// Choose the flight data source and validate search inputs before querying it.
import { adsbProvider } from "./adsb.js";
const API_ORIGIN = "https://aeroapi.flightaware.com/aeroapi";
const FLIGHT_NUMBER_PATTERN = /^(?:[A-Z]{3}|[A-Z0-9]{2})[\s-]?\d{1,4}[A-Z]?$/;
const FLIGHT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TRAVELER_STATUSES = ["Traveling", "Waiting for pickup", "Ready for pickup"];

export class FlightProviderError extends Error {
  // Carry an HTTP status with a readable message so Express can explain provider failures.
  constructor(message, status = 503) {
    super(message);
    this.name = "FlightProviderError";
    this.status = status;
  }
}

// Return a form error for an invalid flight number or date, or null when both pass.
export function validateFlightSearch(flightNumber, flightDate) {
  if (typeof flightNumber !== "string" || !FLIGHT_NUMBER_PATTERN.test(flightNumber.trim().toUpperCase())) {
    return "Enter a valid flight number, such as AAL100 or UA 215.";
  }
  if (typeof flightDate !== "string" || !FLIGHT_DATE_PATTERN.test(flightDate) || !isRealDate(flightDate)) {
    return "Choose a valid flight date.";
  }
  return null;
}

// Check that the requested date falls within the search window supported by AeroAPI.
export function validateLiveSearchDate(flightDate, today = new Date().toISOString().slice(0, 10)) {
  const earliest = shiftDate(today, -9);
  const latest = shiftDate(today, 1);
  if (flightDate < earliest || flightDate > latest) {
    return `Live AeroAPI search supports dates from ${earliest} through ${latest}.`;
  }
  return null;
}

// Choose the source once at startup so the routes can use the same search and lookup methods in every mode.
export function createFlightProvider({ mode, apiKey, cacheSeconds = 60, fetchImpl = fetch }) {
  if (mode === "adsb") return adsbProvider(fetchImpl, FlightProviderError);
  if (mode === "live") return aeroApiProvider(apiKey, cacheSeconds, fetchImpl);
  if (mode !== "demo") throw new Error("Flight provider mode must be adsb, live, or demo.");

  return {
    mode,
    // Generate the dated sample results.
    async searchFlights(flightNumber, flightDate) {
      return demoFlights(flightNumber, flightDate);
    },
    // Reload the specific flight selected for a room, using its provider ID to distinguish repeated flight numbers.
    async getFlight(providerFlightId, snapshot) {
      const flights = demoFlights(snapshot.flightNumber, snapshot.flightDate);
      const fixture = flights.find(flight => flight.providerFlightId === providerFlightId);
      if (!fixture) throw new FlightProviderError("That demo flight is no longer available.", 404);
      return fixture;
    }
  };
}

// Set up FlightAware searches using the API key kept on the server.
function aeroApiProvider(apiKey, cacheSeconds, fetchImpl) {
  if (!apiKey) {
    throw new FlightProviderError("Live flight data is selected, but the server has no AeroAPI key configured.", 503);
  }

  // Send an authenticated AeroAPI request and turn network or provider failures into errors the page can show.
  async function request(path, query) {
    const url = new URL(`${API_ORIGIN}${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);

    let response;
    try {
      response = await fetchImpl(url, {
        headers: { "x-apikey": apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw new FlightProviderError("FlightAware could not be reached. Please try again shortly.");
    }

    if (response.status === 401 || response.status === 403) {
      throw new FlightProviderError("FlightAware rejected the server credentials. Check the AeroAPI key and account access.", 502);
    }
    if (response.status === 429) {
      throw new FlightProviderError("FlightAware is rate limiting requests. Please wait before refreshing.", 429);
    }
    if (!response.ok) {
      throw new FlightProviderError("FlightAware could not provide flight data right now.", response.status >= 500 ? 502 : 503);
    }

    try {
      return await response.json();
    } catch {
      throw new FlightProviderError("FlightAware returned an unreadable response.", 502);
    }
  }

  return {
    mode: "live",
    cacheSeconds,
    // Query FlightAware, then keep departures on the requested local date.
    async searchFlights(flightNumber, flightDate) {
      const window = searchWindow(flightDate);
      const requestedIdent = flightNumber.replace(/\s+/g, "").toUpperCase();
      const response = await request(`/flights/${encodeURIComponent(requestedIdent)}`, {
        ident_type: "designator",
        start: window.start,
        end: window.end,
        max_pages: "2"
      });
      return (response.flights || [])
        .filter((flight) => [flight.ident, flight.ident_icao, flight.ident_iata]
          .some((ident) => typeof ident === "string" && ident.replace(/\s+/g, "").toUpperCase() === requestedIdent))
        .map(normalizeFlight)
        .filter((flight) => localDepartureDate(flight.departureTime, flight.origin.timezone) === flightDate)
        .sort((a, b) => (a.departureTime || "").localeCompare(b.departureTime || ""));
    },
    // Reload the specific flight selected for a room, using its provider ID to distinguish repeated flight numbers.
    async getFlight(providerFlightId) {
      const response = await request(`/flights/${encodeURIComponent(providerFlightId)}`, {
        ident_type: "fa_flight_id"
      });
      const flight = (response.flights || []).find((item) => item.fa_flight_id === providerFlightId);
      if (!flight) throw new FlightProviderError("Flight tracking data is not available yet.", 404);
      return normalizeFlight(flight);
    }
  };
}

// Translate FlightAware status fields into the label shown on the flight card.
function airlineStatus(flight) {
  const text = typeof flight.status === "string" ? flight.status.trim() : "";
  const lower = text.toLowerCase();
  if (flight.cancelled === true || lower.includes("cancel")) return "Canceled";
  if (flight.diverted === true || lower.includes("divert")) return "Diverted";
  if (flight.actual_in || flight.actual_on || flight.arrived === true || lower.includes("landed")) return "Landed";
  if (flight.actual_off || flight.status === "A" || lower.includes("en route") || lower.includes("airborne")) return "Airborne";
  if (text) return text;
  if (flight.scheduled_out || flight.scheduled_off) return "Scheduled";
  return "Status unavailable";
}

// Prefer an actual arrival time, then an estimate, then the published schedule.
function arrivalTime(flight) {
  const actual = flight.actual_in || flight.actual_on;
  if (actual) return { time: actual, kind: "actual" };
  const estimated = flight.estimated_in || flight.estimated_on;
  if (estimated) return { time: estimated, kind: "estimated" };
  const scheduled = flight.scheduled_in || flight.scheduled_on;
  if (scheduled) return { time: scheduled, kind: "scheduled" };
  return null;
}

// Extract the latest supplied position and discard it if its coordinates cannot be plotted.
function lastPosition(flight) {
  const position = flight.last_position || (Array.isArray(flight.positions) ? flight.positions.at(-1) : null);
  const latitude = finiteOrNull(position?.latitude);
  const longitude = finiteOrNull(position?.longitude);
  if (latitude === null || Math.abs(latitude) > 90 || longitude === null || Math.abs(longitude) > 180) return null;
  return {
    latitude,
    longitude,
    timestamp: position.timestamp || null,
    altitudeHundredsOfFeet: finiteOrNull(position.altitude),
    groundspeedKnots: finiteOrNull(position.groundspeed),
    heading: finiteOrNull(position.heading),
    updateType: position.update_type || null
  };
}

// Translate a FlightAware record into the same fields that the browser and rooms use for other sources.
export function normalizeFlight(flight) {
  return {
    flightNumber: (flight.ident_icao || flight.ident_iata || flight.ident || "").replace(/\s+/g, "").toUpperCase(),
    providerFlightId: flight.fa_flight_id || "",
    departureTime: flight.scheduled_out || flight.scheduled_off || null,
    estimatedDepartureTime: flight.estimated_out || flight.estimated_off || null,
    actualDepartureTime: flight.actual_out || flight.actual_off || null,
    arrival: arrivalTime(flight),
    airlineStatus: airlineStatus(flight),
    origin: normalizeAirport(flight.origin),
    destination: normalizeAirport(flight.destination),
    position: lastPosition(flight),
    aircraftType: flight.aircraft_type || null
  };
}

// Collect the airport codes, display name, city and time zone from an AeroAPI airport record.
function normalizeAirport(airport) {
  return {
    station: airport?.code_icao || null,
    code: airport?.code_iata || airport?.code || airport?.code_icao || null,
    name: airport?.name || null,
    city: airport?.city || null,
    timezone: airport?.timezone || null
  };
}

// Convert a supplied reading to a number while preserving missing readings as null.
function finiteOrNull(value) {
  const number = Number(value);
  return value == null || String(value).trim() === "" || !Number.isFinite(number) ? null : number;
}

// Build repeatable sample flights for the requested number and date when demo mode is selected.
function demoFlights(flightNumber, flightDate) {
  const ident = flightNumber.replace(/\s+/g, "").toUpperCase();
  const day = Date.parse(`${flightDate}T00:00:00Z`);
  // Turn a sample hour and minute into a UTC timestamp on the date the visitor selected.
  const makeTime = (hours, minutes = 0) => new Date(day + hours * 3600000 + minutes * 60000).toISOString();
  // Create one sample flight with the same fields the browser receives from a live source.
  const make = (key, status, route, position, arrivalKind, departureHour, arrivalHour) => {
    const arrival = status === "Canceled" ? null : {
      time: makeTime(arrivalHour),
      kind: arrivalKind
    };
    return {
      flightNumber: ident, flightDate,
      providerFlightId: `demo-${ident}-${flightDate}-${key}`,
      departureTime: makeTime(departureHour),
      estimatedDepartureTime: status === "Scheduled" ? makeTime(departureHour, 20) : null,
      actualDepartureTime: status === "Airborne" || status === "Landed" ? makeTime(departureHour, 12) : null,
      arrival,
      airlineStatus: status,
      origin: route.origin,
      destination: route.destination,
      position: position ? {
        latitude: position[0],
        longitude: position[1],
        timestamp: makeTime(departureHour + 2, 15),
        altitudeHundredsOfFeet: 340,
        groundspeedKnots: 462,
        heading: 91,
        updateType: "A"
      } : null,
      aircraftType: "A321",
      demoFixture: true
    };
  };

  const routes = [
    { origin: { code: "JFK", station: "KJFK", name: "John F. Kennedy International", city: "New York", timezone: "America/New_York" }, destination: { code: "LAX", station: "KLAX", name: "Los Angeles International", city: "Los Angeles", timezone: "America/Los_Angeles" } },
    { origin: { code: "JFK", station: "KJFK", name: "John F. Kennedy International", city: "New York", timezone: "America/New_York" }, destination: { code: "SFO", station: "KSFO", name: "San Francisco International", city: "San Francisco", timezone: "America/Los_Angeles" } }
  ];

  return [
    make("scheduled", "Scheduled", routes[0], null, "estimated", 13, 16),
    make("airborne", "Airborne", routes[0], [39.7392, -104.9903], "estimated", 10, 16),
    make("landed", "Landed", routes[1], [37.6213, -122.379], "actual", 5, 8),
    make("canceled", "Canceled", routes[1], null, "scheduled", 15, 18),
    make("no-position", "Airborne", routes[1], null, "estimated", 12, 18)
  ];
}

// Search adjacent UTC dates so a departure near local midnight can still be found.
function searchWindow(flightDate) {
  return { start: shiftDate(flightDate, -1), end: shiftDate(flightDate, 1) };
}

// Move a calendar date forward or backward by the specified number of UTC days.
function shiftDate(date, offset) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

// Convert a departure timestamp to the origin airport’s calendar date for matching the search.
function localDepartureDate(value, timezone) {
  if (!value) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date(value));
    const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    return value.slice(0, 10);
  }
}

// Round-trip the date through JavaScript to reject impossible entries such as February 30.
function isRealDate(value) {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export { FLIGHT_NUMBER_PATTERN, FLIGHT_DATE_PATTERN, TRAVELER_STATUSES };
