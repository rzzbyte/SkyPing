import test from "node:test";
import assert from "node:assert/strict";
import { formatFlightTime } from "../public/time.js";

test("fixed arrival timestamps include the correct local time and time-zone label", () => {
  const timestamp = "2025-01-15T20:30:00Z";
  assert.match(formatFlightTime(timestamp, "America/New_York"), /3:30 PM EST/);
  assert.match(formatFlightTime(timestamp, "America/Los_Angeles"), /12:30 PM PST/);
  assert.equal(formatFlightTime(null, "UTC"), "Unavailable");
});
