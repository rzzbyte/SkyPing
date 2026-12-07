import { adsbProvider } from "./adsb.js";
const API_ORIGIN = "https://aeroapi.flightaware.com/aeroapi";
const FLIGHT_NUMBER_PATTERN = /^(?:[A-Z]{3}|[A-Z0-9]{2})[\s-]?\d{1,4}[A-Z]?$/;
const FLIGHT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TRAVELER_STATUSES = ["Traveling", "Waiting for pickup", "Ready for pickup"];

export class FlightProviderError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.name = "FlightProviderError";
    this.status = status;
  }
}

export function validateFlightSearch(flightNumber, flightDate) {
  if (typeof flightNumber !== "string" || !FLIGHT_NUMBER_PATTERN.test(flightNumber.trim().toUpperCase())) {
    return "Enter a valid flight number, such as AAL100 or UA 215.";
  }
  if (typeof flightDate !== "string" || !FLIGHT_DATE_PATTERN.test(flightDate) || !isRealDate(flightDate)) {
    return "Choose a valid flight date.";
  }
  return null;
}

export function validateLiveSearchDate(flightDate, today = new Date().toISOString().slice(0, 10)) {
  const earliest = shiftDate(today, -9);
  const latest = shiftDate(today, 1);
  if (flightDate < earliest || flightDate > latest) {
    return `Live AeroAPI search supports dates from ${earliest} through ${latest}.`;
  }
  return null;
}

export function createFlightProvider({ mode, apiKey, cacheSeconds = 60, fetchImpl = fetch }) {
  if (mode === "adsb") return adsbProvider(fetchImpl, FlightProviderError);
  if (mode === "demo") {
    return {
      mode,
      searchFlights: async (flightNumber, flightDate) => demoFlights(flightNumber, flightDate),
      getFlight: async (providerFlightId, snapshot) => {
        const fixture = demoFlights(snapshot.flightNumber, snapshot.flightDate)
          .find((flight) => flight.providerFlightId === providerFlightId);
        if (!fixture) throw new FlightProviderError("That demo flight is no longer available.", 404);
        return fixture;
      }
    };
  }

  if (mode !== "live") throw new Error("Flight provider mode must be adsb, live, or demo.");
  if (!apiKey) {
    throw new FlightProviderError("Live flight data is selected, but the server has no AeroAPI key configured.", 503);
  }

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
    mode,
    cacheSeconds,
    async searchFlights(flightNumber, flightDate) {
      const window = searchWindow(flightDate);
      const response = await request(`/flights/${encodeURIComponent(flightNumber.replace(/\s+/g, "").toUpperCase())}`, {
        ident_type: "designator",
        start: window.start,
        end: window.end,
        max_pages: "2"
      });
      const requestedIdent = flightNumber.replace(/\s+/g, "").toUpperCase();
      return (response.flights || [])
        .filter((flight) => [flight.ident, flight.ident_icao, flight.ident_iata]
          .some((ident) => typeof ident === "string" && ident.replace(/\s+/g, "").toUpperCase() === requestedIdent))
        .map(normalizeFlight)
        .filter((flight) => localDepartureDate(flight.departureTime, flight.origin.timezone) === flightDate)
        .sort((a, b) => (a.departureTime || "").localeCompare(b.departureTime || ""));
    },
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

export function normalizeFlight(flight) {
  const statusText = typeof flight.status === "string" ? flight.status.trim() : "";
  let status = "Status unavailable";
  if (flight.cancelled === true || statusText.toLowerCase().includes("cancel")) status = "Canceled";
  else if (flight.diverted === true || statusText.toLowerCase().includes("divert")) status = "Diverted";
  else if (flight.actual_in || flight.actual_on || flight.arrived === true || statusText.toLowerCase().includes("landed")) status = "Landed";
  else if (flight.actual_off || flight.status === "A" || statusText.toLowerCase().includes("en route") || statusText.toLowerCase().includes("airborne")) status = "Airborne";
  else if (statusText) status = statusText;
  else if (flight.scheduled_out || flight.scheduled_off) status = "Scheduled";

  const position = flight.last_position || (Array.isArray(flight.positions) ? flight.positions.at(-1) : null);
  const latitude = finiteOrNull(position?.latitude);
  const longitude = finiteOrNull(position?.longitude);
  const validPosition = position
    && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
  const arrival = flight.actual_in || flight.actual_on
    ? { time: flight.actual_in || flight.actual_on, kind: "actual" }
    : flight.estimated_in || flight.estimated_on
      ? { time: flight.estimated_in || flight.estimated_on, kind: "estimated" }
      : flight.scheduled_in || flight.scheduled_on
        ? { time: flight.scheduled_in || flight.scheduled_on, kind: "scheduled" }
        : null;

  return {
    flightNumber: (flight.ident_icao || flight.ident_iata || flight.ident || "").replace(/\s+/g, "").toUpperCase(),
    providerFlightId: flight.fa_flight_id || "",
    departureTime: flight.scheduled_out || flight.scheduled_off || null,
    estimatedDepartureTime: flight.estimated_out || flight.estimated_off || null,
    actualDepartureTime: flight.actual_out || flight.actual_off || null,
    arrival,
    airlineStatus: status,
    origin: normalizeAirport(flight.origin),
    destination: normalizeAirport(flight.destination),
    position: validPosition ? {
      latitude,
      longitude,
      timestamp: position.timestamp || null,
      altitudeHundredsOfFeet: finiteOrNull(position.altitude),
      groundspeedKnots: finiteOrNull(position.groundspeed),
      heading: finiteOrNull(position.heading),
      updateType: position.update_type || null
    } : null,
    aircraftType: flight.aircraft_type || null
  };
}

function normalizeAirport(airport) {
  return {
    station: airport?.code_icao || null,
    code: airport?.code_iata || airport?.code || airport?.code_icao || null,
    name: airport?.name || null,
    city: airport?.city || null,
    timezone: airport?.timezone || null
  };
}

function finiteOrNull(value) {
  const number = Number(value);
  return value == null || String(value).trim() === "" || !Number.isFinite(number) ? null : number;
}

function demoFlights(flightNumber, flightDate) {
  const ident = flightNumber.replace(/\s+/g, "").toUpperCase();
  const day = Date.parse(`${flightDate}T00:00:00Z`);
  const makeTime = (hours, minutes = 0) => new Date(day + hours * 3600000 + minutes * 60000).toISOString();
  const make = (key, offset, status, route, position, arrivalKind, departureHour, arrivalHour) => {
    const arrival = status === "Canceled" ? null : {
      time: makeTime(arrivalHour),
      kind: arrivalKind
    };
    return {
      flightNumber: ident, flightDate,
      providerFlightId: `demo-${ident}-${flightDate}-${key}`,
      departureTime: makeTime(departureHour + offset),
      estimatedDepartureTime: status === "Scheduled" ? makeTime(departureHour + offset, 20) : null,
      actualDepartureTime: status === "Airborne" || status === "Landed" ? makeTime(departureHour + offset, 12) : null,
      arrival,
      airlineStatus: status,
      origin: route.origin,
      destination: route.destination,
      position: position ? {
        latitude: position[0],
        longitude: position[1],
        timestamp: makeTime(departureHour + offset + 2, 15),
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
    make("scheduled", 0, "Scheduled", routes[0], null, "estimated", 13, 16),
    make("airborne", 1, "Airborne", routes[0], [39.7392, -104.9903], "estimated", 9, 16),
    make("landed", 0, "Landed", routes[1], [37.6213, -122.379], "actual", 5, 8),
    make("canceled", 0, "Canceled", routes[1], null, "scheduled", 15, 18),
    make("no-position", 2, "Airborne", routes[1], null, "estimated", 10, 18)
  ];
}

function searchWindow(flightDate) {
  return { start: shiftDate(flightDate, -1), end: shiftDate(flightDate, 1) };
}

function shiftDate(date, offset) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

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

function isRealDate(value) {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export { FLIGHT_NUMBER_PATTERN, FLIGHT_DATE_PATTERN, TRAVELER_STATUSES };
