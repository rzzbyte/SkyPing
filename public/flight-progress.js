// Distances are great-circle estimates, not a reconstruction of the flown track.
function milesBetween([lat1, lon1], [lat2, lon2]) {
  // Convert degrees to radians for the great-circle distance formula. 7,918 miles is Earth’s approximate diameter.
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 7918 * Math.asin(Math.sqrt(Math.min(1, a)));
}

// Use flight status, reported position or elapsed flight time to estimate how far the flight has progressed.
export function flightProgress(flight, origin, destination, now = Date.now()) {
  const status = (flight.airlineStatus || "").toLowerCase();
  if (/cancel|divert|return/.test(status)) return { percent: null, label: flight.airlineStatus };
  if (/landed|arrived|completed/.test(status)) return { percent: 100, label: "Arrived" };
  if (!flight.actualDepartureTime && /scheduled|boarding|pre.flight/.test(status)) return { percent: 0, label: "Awaiting departure" };
  const active = Boolean(flight.actualDepartureTime) || /airborne|departed|en.route|in.flight|^active$/.test(status);
  if (active && flight.position && origin && destination) {
    const point = [flight.position.latitude, flight.position.longitude];
    // Compare the distance from the origin to the plane with the remaining distance to the destination.
    const traveled = milesBetween(origin, point);
    const remaining = milesBetween(point, destination);
    if (traveled + remaining > 0 && milesBetween(origin, destination) > 1) {
      return { percent: Math.min(99, Math.round(100 * traveled / (traveled + remaining))),
        label: "Estimated from reported position", remaining: Math.round(remaining) };
    }
  }
  // When distance cannot be estimated, compare elapsed time with the expected trip duration.
  const start = Date.parse(flight.actualDepartureTime || flight.departureTime);
  const end = Date.parse(flight.arrival?.time);
  if (active && now >= start && end > start) {
    return { percent: Math.min(99, Math.round(100 * (now - start) / (end - start))), label: "Estimated from flight times" };
  }
  if (!origin || !destination) return { percent: null, label: "Waiting for route details" };
  return { percent: null, label: "Waiting for flight timing" };
}
