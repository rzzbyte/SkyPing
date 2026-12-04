import test from "node:test";
import assert from "node:assert/strict";
import { startTestApp, requestJson, jsonBody } from "./helpers.js";
import { createFlightProvider, FlightProviderError } from "../src/flight-service.js";

const flightDate = "2025-01-15";

test("room owner can create, view, update, and delete while public visitors remain read-only", async (t) => {
  const { baseUrl } = await startTestApp(t);
  const search = await requestJson(baseUrl, `/api/flights?flightNumber=AAL100&date=${flightDate}`);
  assert.equal(search.response.status, 200);
  assert.equal(search.body.data.flights.length, 5);

  const selectedFlight = { ...search.body.data.flights[0], flightDate };
  const created = await requestJson(baseUrl, "/api/rooms", {
    method: "POST",
    ...jsonBody({ flight: selectedFlight, title: "Meet me at arrivals", pickupNote: "Door 4", travelerStatus: "Traveling" })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  const { room, ownerCredential } = created.body.data;
  assert.equal(room.title, "Meet me at arrivals");
  assert.ok(ownerCredential);
  assert.equal(JSON.stringify(room).includes(ownerCredential), false);

  const publicView = await requestJson(baseUrl, `/api/rooms/${room.shareId}`);
  assert.equal(publicView.response.status, 200);
  assert.equal(publicView.body.data.room.pickupNote, "Door 4");
  assert.equal(JSON.stringify(publicView.body).includes(ownerCredential), false);
  assert.equal(JSON.stringify(publicView.body).includes("owner_token_hash"), false);

  const deniedUpdate = await requestJson(baseUrl, `/api/rooms/${room.shareId}`, {
    method: "PATCH",
    ...jsonBody({ title: "Changed", pickupNote: "Wrong", travelerStatus: "Ready for pickup" })
  });
  assert.equal(deniedUpdate.response.status, 401);
  const deniedDelete = await requestJson(baseUrl, `/api/rooms/${room.shareId}`, { method: "DELETE" });
  assert.equal(deniedDelete.response.status, 401);
  assert.equal((await requestJson(baseUrl, `/api/rooms/${room.shareId}`)).response.status, 200);

  const updated = await requestJson(baseUrl, `/api/rooms/${room.shareId}`, {
    method: "PATCH",
    ...jsonBody({ title: "Updated pickup", pickupNote: "Terminal 5, rideshare level", travelerStatus: "Ready for pickup" }),
    headers: { Authorization: `Bearer ${ownerCredential}`, "Content-Type": "application/json" }
  });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.body.data.room.pickupNote, "Terminal 5, rideshare level");
  assert.equal(updated.body.data.room.travelerStatus, "Ready for pickup");

  const invalidUpdate = await requestJson(baseUrl, `/api/rooms/${room.shareId}`, {
    method: "PATCH",
    ...jsonBody({ title: "x".repeat(81), pickupNote: "", travelerStatus: "Traveling" }),
    headers: { Authorization: `Bearer ${ownerCredential}`, "Content-Type": "application/json" }
  });
  assert.equal(invalidUpdate.response.status, 400);

  const ownerView = await requestJson(baseUrl, `/api/rooms/${room.shareId}/owner`, {
    headers: { Authorization: `Bearer ${ownerCredential}` }
  });
  assert.equal(ownerView.response.status, 200);
  assert.equal(ownerView.body.data.room.title, "Updated pickup");

  const deleted = await requestJson(baseUrl, `/api/rooms/${room.shareId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${ownerCredential}` }
  });
  assert.equal(deleted.response.status, 204);
  assert.equal((await requestJson(baseUrl, `/api/rooms/${room.shareId}`)).response.status, 404);
});

test("server rejects invalid room input and does not silently replace provider errors with demo data", async (t) => {
  const provider = {
    mode: "live",
    searchFlights: async () => { throw new FlightProviderError("Provider unavailable", 503); },
    getFlight: async () => { throw new FlightProviderError("Provider unavailable", 503); }
  };
  const { baseUrl } = await startTestApp(t, { provider, mode: "live" });
  const invalidSearch = await requestJson(baseUrl, "/api/flights?flightNumber=!!!&date=2025-01-15");
  assert.equal(invalidSearch.response.status, 400);

  const liveDate = new Date().toISOString().slice(0, 10);
  const failedSearch = await requestJson(baseUrl, `/api/flights?flightNumber=AAL100&date=${liveDate}`);
  assert.equal(failedSearch.response.status, 503);
  assert.equal(failedSearch.body.error.message, "Provider unavailable");
  assert.equal(JSON.stringify(failedSearch.body).includes("DEMO"), false);

  const invalidCreate = await requestJson(baseUrl, "/api/rooms", {
    method: "POST",
    ...jsonBody({ flight: { flightNumber: "AAL100", flightDate, providerFlightId: "demo-flight-123" }, title: " " })
  });
  assert.equal(invalidCreate.response.status, 400);
});

test("public room keeps the last successful tracking data when a refresh fails", async (t) => {
  const demo = createFlightProvider({ mode: "demo" });
  let lookupCount = 0;
  const provider = {
    mode: "demo",
    searchFlights: demo.searchFlights,
    getFlight: async (...args) => {
      lookupCount += 1;
      if (lookupCount > 1) throw new FlightProviderError("Private provider detail");
      return demo.getFlight(...args);
    }
  };
  const { baseUrl, database } = await startTestApp(t, { provider });
  const [flight] = (await requestJson(baseUrl, `/api/flights?flightNumber=AAL100&date=${flightDate}`)).body.data.flights;
  const created = await requestJson(baseUrl, "/api/rooms", {
    method: "POST",
    ...jsonBody({ flight: { ...flight, flightDate }, title: "Stale data test" })
  });
  const room = created.body.data.room;
  const cached = database.getCachedTracking(room.providerFlightId);
  database.saveTracking(room.providerFlightId, cached.payload, cached.fetchedAt, "2000-01-01T00:00:00.000Z");

  const response = await requestJson(baseUrl, `/api/rooms/${room.shareId}`);
  assert.equal(response.response.status, 200);
  assert.equal(response.body.data.tracking.stale, true);
  assert.equal(response.body.data.tracking.data.providerFlightId, room.providerFlightId);
  assert.ok(response.body.data.tracking.warning);
  assert.equal(JSON.stringify(response.body).includes("Private provider detail"), false);
});

test("direct share paths return the frontend for browser refreshes", async (t) => {
  const { baseUrl } = await startTestApp(t);
  const response = await fetch(`${baseUrl}/room/${"a".repeat(32)}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(await response.text(), /SkyPing/);
});
