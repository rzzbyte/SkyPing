export function getViewerTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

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
