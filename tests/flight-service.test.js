import test from "node:test";
import assert from "node:assert/strict";
import {
  createFlightProvider,
  FlightProviderError,
  normalizeFlight,
  validateFlightSearch,
  validateLiveSearchDate
} from "../src/flight-service.js";

const rawFlight = {
  ident: "AAL100",
  ident_icao: "AAL100",
  ident_iata: "AA100",
  fa_flight_id: "AAL100-1234567890-airline-0001",
  origin: { code_iata: "JFK", city: "New York", timezone: "America/New_York" },
  destination: { code_iata: "LAX", city: "Los Angeles", timezone: "America/Los_Angeles" },
  scheduled_out: "2025-01-16T04:30:00Z",
  estimated_in: "2025-01-16T12:30:00Z",
  status: "En Route",
  last_position: null
};

test("flight normalization distinguishes estimated arrival and missing position", () => {
  const flight = normalizeFlight(rawFlight);
  assert.equal(flight.flightNumber, "AAL100");
  assert.equal(flight.providerFlightId, rawFlight.fa_flight_id);
  assert.equal(flight.airlineStatus, "Airborne");
  assert.deepEqual(flight.arrival, { time: rawFlight.estimated_in, kind: "estimated" });
  assert.equal(flight.position, null);
  assert.equal(flight.destination.timezone, "America/Los_Angeles");
});

test("flight normalization does not infer a landing from elapsed schedule time", () => {
  const flight = normalizeFlight({ ...rawFlight, status: null, estimated_in: null });
  assert.equal(flight.airlineStatus, "Scheduled");
  assert.equal(flight.arrival, null);
  assert.equal(flight.position, null);
});

test("demo provider returns deterministic examples for all requested scenarios", async () => {
  const provider = createFlightProvider({ mode: "demo" });
  const first = await provider.searchFlights("AAL100", "2025-01-15");
  const second = await provider.searchFlights("AAL100", "2025-01-15");
  assert.deepEqual(first, second);
  assert.deepEqual(new Set(first.map((flight) => flight.airlineStatus)), new Set(["Scheduled", "Airborne", "Landed", "Canceled"]));
  assert.ok(first.some((flight) => flight.airlineStatus === "Airborne" && !flight.position));
  assert.ok(first.every((flight) => flight.demoFixture === true));
});

test("search validation rejects malformed dates and limits live AeroAPI date windows", () => {
  assert.match(validateFlightSearch("AAL100", "2025-02-30"), /valid flight date/i);
  assert.equal(validateFlightSearch("AAL100", "2025-01-15"), null);
  assert.equal(validateLiveSearchDate("2025-01-10", "2025-01-15"), null);
  assert.match(validateLiveSearchDate("2025-01-05", "2025-01-15"), /supports dates/i);
  assert.match(validateLiveSearchDate("2025-01-17", "2025-01-15"), /supports dates/i);
});

test("live AeroAPI search uses the documented flight endpoint and date window", async () => {
  let requestedUrl;
  let receivedKey;
  const provider = createFlightProvider({
    mode: "live",
    apiKey: "server-only-test-key",
    fetchImpl: async (url, options) => {
      requestedUrl = new URL(url);
      receivedKey = options.headers["x-apikey"];
      return new Response(JSON.stringify({ flights: [rawFlight] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  });
  const flights = await provider.searchFlights("AAL100", "2025-01-15");
  assert.equal(requestedUrl.pathname, "/aeroapi/flights/AAL100");
  assert.equal(requestedUrl.searchParams.get("ident_type"), "designator");
  assert.equal(requestedUrl.searchParams.get("start"), "2025-01-14");
  assert.equal(requestedUrl.searchParams.get("end"), "2025-01-16");
  assert.equal(receivedKey, "server-only-test-key");
  assert.equal(flights.length, 1);
  assert.equal(flights[0].flightDate, undefined);
  assert.equal(flights[0].providerFlightId, rawFlight.fa_flight_id);

  const iataSearch = await provider.searchFlights("AA100", "2025-01-15");
  assert.equal(iataSearch.length, 1);
  assert.equal(iataSearch[0].flightNumber, "AAL100");
});

test("live provider rate limits are clear and never fall back to demo data", async () => {
  const provider = createFlightProvider({
    mode: "live",
    apiKey: "server-only-test-key",
    fetchImpl: async () => new Response("{}", { status: 429 })
  });
  await assert.rejects(
    provider.searchFlights("AAL100", "2025-01-15"),
    (error) => error instanceof FlightProviderError
      && error.status === 429
      && /rate limiting/i.test(error.message)
      && !error.message.includes("server-only-test-key")
  );
});

test("a partial position leaves the map unavailable and zero is a valid coordinate", () => {
  for (const latitude of [null, "", " "]) {
    assert.equal(normalizeFlight({ ...rawFlight, last_position: { latitude, longitude: 15 } }).position, null);
  }
  assert.equal(normalizeFlight({ ...rawFlight, last_position: { latitude: 0, longitude: 15 } }).position.latitude, 0);
});
