import test from "node:test";
import assert from "node:assert/strict";
import { flightProgress } from "../public/flight-progress.js";

test("progress follows the measured position, including across the dateline", () => {
  const flight = { airlineStatus: "Departed", position: { latitude: 0, longitude: 180 } };
  const p = flightProgress(flight, [0, 170], [0, -170]);
  assert.equal(p.percent, 50);
  assert.ok(p.remaining > 680 && p.remaining < 700);
});

test("a schedule alone cannot mark an aircraft airborne or arrived", () => {
  const flight = { departureTime: "2026-12-06T10:00:00Z", arrival: { time: "2026-12-06T12:00:00Z" } };
  const now = Date.parse("2026-12-06T11:00:00Z");
  const progress = (airlineStatus, time = now) => flightProgress({ ...flight, airlineStatus }, null, null, time).percent;
  assert.equal(progress("Scheduled"), 0);
  assert.equal(progress("Departed"), 50);
  assert.equal(progress("Departed", now + 7200000), 99);
  assert.equal(progress("Arrived"), 100);
  assert.equal(progress("Canceled"), null);
  assert.equal(progress("Diverted"), null);
  assert.equal(flightProgress({ airlineStatus: "Airborne" }).percent, null);
});
