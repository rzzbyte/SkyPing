import test from "node:test";
import assert from "node:assert/strict";
import { createFlightProvider } from "../src/flight-service.js";

const day = new Date().toISOString().slice(0, 10);
const sample = { flight: "UAL215  ", hex: "a12345", lat: 0, lon: -73.2, seen_pos: 1, alt_baro: 25000, gs: 420 };
function tracker(rows) {
  return createFlightProvider({ mode: "adsb", fetchImpl: async url => {
    assert.ok(url.endsWith("/callsign/UAL215"));
    return Response.json({ now: Date.now(), ac: rows });
  } });
}

test("live callsign search normalizes the airline number and keeps only recent valid fixes", async () => {
  const provider = tracker([sample, { ...sample, seen_pos: 600 }, { ...sample, lon: null }, { ...sample, flight: "UAL2150" }]);
  const flights = await provider.searchFlights("UA 215", day);
  assert.equal(flights.length, 1);
  const [f] = flights;
  assert.equal(f.flightNumber, "UAL215");
  assert.equal(f.position.latitude, 0);
  assert.equal(f.position.altitudeHundredsOfFeet, 250);
  assert.equal(f.arrival, null);
  assert.deepEqual(f.destination, {});
  assert.equal((await provider.getFlight(f.providerFlightId, f)).providerFlightId, f.providerFlightId);
  await assert.rejects(() => provider.getFlight(f.providerFlightId.replace("a12345", "b99999"), f), /recent receiver position/);
  await assert.rejects(() => provider.getFlight(f.providerFlightId, { flightDate: "2000-01-01" }), /ended/);
});

test("ground reports preserve zero speed and do not assert a scheduled arrival", async () => {
  const provider = tracker([{ ...sample, gs: 0, alt_baro: "ground" }]);
  const [f] = await provider.searchFlights("UAL215", day);
  assert.equal(f.airlineStatus, "On ground");
  assert.equal(f.position.groundspeedKnots, 0);
  assert.equal(f.arrival, null);
  await assert.rejects(() => provider.searchFlights("UAL215", "2000-01-01"), /today/);
});
