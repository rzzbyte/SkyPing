// Format flight times for the traveler and the arrival airport.
export function getViewerTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

// Show a timestamp as a dated local time in the specified time zone.
export function formatFlightTime(value, timeZone = getViewerTimeZone()) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Unavailable";
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short"
    }).format(new Date(value));
  } catch {
    return "Unavailable";
  }
}

// Show the clock time and zone for a timestamp without repeating its date.
export function formatClockTime(value, timeZone = getViewerTimeZone()) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Unavailable";
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short"
    }).format(new Date(value));
  } catch {
    return "Unavailable";
  }
}

// Display a calendar date without moving it into a neighboring day through time-zone conversion.
export function formatDateOnly(value) {
  if (!value) return "Date unavailable";
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date)
    : "Date unavailable";
}

// Build the search form’s default date from the visitor’s local calendar.
export function localDateToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${value.year}-${value.month}-${value.day}`;
}
