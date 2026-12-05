import test from "node:test";
import assert from "node:assert/strict";
import { createFlightProvider } from "../src/flight-service.js";

const day = new Date().toISOString().slice(0, 10);
const scheduled = { flightId: 123, ticketHeader: { carrier: { fs: "WN" }, flightNumber: "4578" },
  schedule: { scheduledDeparture: day + "T06:20:00", scheduledDepartureUTC: day + "T14:20:00Z", scheduledArrivalUTC: day + "T16:55:00Z" },
  status: { status: "Scheduled" }, departureAirport: { iata: "SFO", gate: "D6", terminal: "2" },
  arrivalAirport: { iata: "DEN" }, positional: { flexTrack: { tailNumber: "N123AB" } } };

function providerFor(flight, radarAvailable = true, otherDays = []) {
  return createFlightProvider({ mode: "adsb", fetchImpl: async url => {
    if (url.includes("flightstats.com")) {
      assert.ok(url.includes("/WN/4578?"));
      const state = { props: { initialState: { flightTracker: { flight, otherDays } } } };
      return new Response("<script>__NEXT_DATA__ = " + JSON.stringify(state) + ";__NEXT_LOADED_PAGES__=[];</script>");
    }
    if (!radarAvailable) return new Response("", { status: 503 });
    return Response.json({ now: Date.now(), ac: [
      { flight: "SWA4578", hex: "abcdef", r: "N123AB", lat: 39, lon: -108, seen_pos: 0, alt_baro: 35000 }
    ] });
  } });
}

test("a passenger can find and open a scheduled flight before a position exists", async () => {
  const p = providerFor(scheduled, false);
  const [f] = await p.searchFlights("SWA4578", day);
  assert.equal(f.origin.gate, "D6");
  assert.equal(f.flightNumber, "WN4578");
  assert.equal(f.destination.code, "DEN");
  assert.equal(f.arrival.kind, "scheduled");
  assert.equal(f.position, null);
  assert.deepEqual(await p.getFlight(f.providerFlightId, f), f);
  await assert.rejects(() => p.getFlight(f.providerFlightId.replace(/:123$/, ":124"), f));
  await assert.rejects(() => p.getFlight(f.providerFlightId, { flightDate: "2020-01-01" }));
});

test("only the active scheduled leg can receive a matching aircraft fix", async () => {
  const find = async f => (await providerFor(f).searchFlights("WN4578", day))[0];
  assert.equal((await find(scheduled)).position, null);
  const active = { ...scheduled, status: { status: "Departed" } };
  assert.equal((await find(active)).position.latitude, 39);
  assert.equal((await find({ ...active, positional: {} })).position, null);
});

test("an empty FlightStats calendar returns no matches for the requested date", async () => {
  const future = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  assert.deepEqual(await providerFor({}, true, "").searchFlights("WN4578", future), []);
});
