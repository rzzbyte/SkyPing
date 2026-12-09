// Read the dated flight records published with the public FlightStats tracker page.
const base = "https://www.flightstats.com/v2/flight-tracker";
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Keep the airport name, code, time zone and boarding details used on the flight card.
function airport(raw) {
  return { code: raw.iata || raw.fs, city: raw.city, name: raw.name, timezone: raw.timeZoneRegionName,
    gate: raw.gate || null, terminal: raw.terminal || null };
}

// Fetch a FlightStats page and extract the flight records embedded in its HTML.
async function readTracker(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { Accept: "text/html" }, signal: AbortSignal.timeout(6500) });
  if (!response.ok) throw Error("Schedule source unavailable");
  const html = await response.text();
  const state = html.match(/<script>\s*__NEXT_DATA__\s*=\s*([\s\S]*?);\s*__NEXT_LOADED_PAGES__/);
  const tracker = state && JSON.parse(state[1]).props.initialState.flightTracker;
  if (!tracker) throw Error("Unreadable flight schedule");
  return tracker;
}

// Get the calendar date in New York so the departure board uses JFK’s local day.
export function jfkDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(now);
}

// Read the dated JFK board and suggest up to six flight numbers closest to the current time.
export async function jfkDepartures(fetchImpl, date = jfkDate()) {
  const [year, month, day] = date.split("-");
  const url = base + "/departures/JFK?" + new URLSearchParams({ year, month, date: day });
  const tracker = await readTracker(fetchImpl, url);
  if (tracker.route?.header?.departureAirport?.iata !== "JFK") return [];
  const rows = (tracker.route.flights || []).filter(row => {
    if (row.operatedBy || !row.url || !/^[A-Z0-9]{2}$/.test(row.carrier?.fs) || !/^\d{1,4}$/.test(row.carrier.flightNumber)) return false;
    const params = new URL(row.url, base).searchParams;
    return params.get("year") === year && Number(params.get("month")) === Number(month) && Number(params.get("date")) === Number(day);
  });
  rows.sort((a, b) => Math.abs(Date.parse(a.sortTime) - Date.now()) - Math.abs(Date.parse(b.sortTime) - Date.now()));
  return [...new Set(rows.map(row => row.carrier.fs + row.carrier.flightNumber))].slice(0, 6);
}

// Find the IDs of other departures that use this ticket number on the same day.
function otherLegIds(tracker, date) {
  if (!Array.isArray(tracker.otherDays)) return [];
  const [year, month, day] = date.split("-");
  const label = day + "-" + months[Number(month) - 1];
  const entry = tracker.otherDays.find(item => String(item.year) === year && item.date1 === label);
  const ids = new Set();
  for (const flight of entry?.flights || []) {
    const id = new URL(flight.url, base).searchParams.get("flightId");
    if (/^\d+$/.test(id) && id !== String(tracker.flight?.flightId)) ids.add(id);
  }
  return [...ids];
}

// Check the carrier, number, departure date and optional flight ID before showing a schedule.
function matchesRequest(flight, carrier, number, date, selectedId) {
  if (!flight?.schedule || !flight.departureAirport || !flight.arrivalAirport) return false;
  const ticket = flight.ticketHeader;
  return ticket?.carrier?.fs === carrier
    && String(ticket.flightNumber) === number
    && String(flight.schedule.scheduledDeparture).startsWith(date + "T")
    && /^\d+$/.test(flight.flightId)
    && (!selectedId || selectedId === String(flight.flightId));
}

// Convert a schedule record into SkyPing’s flight format, including the most specific arrival time available.
function formatFlight(flight, ident, date, url) {
  const schedule = flight.schedule;
  const detail = new URL(url);
  detail.searchParams.set("flightId", flight.flightId);
  const kind = schedule.estimatedActualArrivalTitle?.toLowerCase();
  let arrival = { time: schedule.scheduledArrivalUTC, kind: "scheduled" };
  if (schedule.estimatedActualArrivalUTC && ["actual", "estimated"].includes(kind)) {
    arrival = { time: schedule.estimatedActualArrivalUTC, kind };
  }
  const result = {
    flightNumber: ident,
    flightDate: date,
    providerFlightId: `schedule:${date}:${ident}:${flight.flightId}`,
    departureTime: schedule.scheduledDepartureUTC,
    actualDepartureTime: schedule.estimatedActualDepartureTitle === "Actual" ? schedule.estimatedActualDepartureUTC : null,
    arrival,
    origin: airport(flight.departureAirport),
    destination: airport(flight.arrivalAirport),
    airlineStatus: flight.status?.status || "Status unavailable",
    aircraftType: flight.additionalFlightInfo?.equipment?.name || null,
    registration: flight.positional?.flexTrack?.tailNumber || null,
    scheduleUrl: detail.href,
    position: null
  };
  if (flight.scheduleAsOf) result.scheduleAsOf = flight.scheduleAsOf;
  return result;
}

// Build a lookup that shares pending requests and remembers recently loaded schedule pages.
export function createScheduleLookup(fetchImpl) {
  const cache = new Map();
  const pending = new Map();

  // Read the schedule and keep the aircraft registration used to match it to a receiver report.
  async function fetchPage(url) {
    const tracker = await readTracker(fetchImpl, url);
    if (!Object.hasOwn(tracker, "flight")) throw Error("Unreadable flight schedule");
    // Keep only the fields the room consumes, never the upstream track history.
    const flight = tracker.flight;
    if (flight?.positional) flight.positional = { flexTrack: { tailNumber: flight.positional.flexTrack?.tailNumber } };
    return tracker;
  }

  // Reuse a recent schedule or fetch it again. Mark the saved copy with its timestamp if the refresh fails.
  async function page(url) {
    const cached = cache.get(url);
    if (cached && Date.now() - cached.fetched < 60000) return cached.tracker;
    let tracker;
    try {
      if (!pending.has(url)) pending.set(url, fetchPage(url).finally(() => pending.delete(url)));
      tracker = await pending.get(url);
    } catch (error) {
      if (!cached?.tracker.flight || Date.now() - cached.fetched > 15 * 60000) throw error;
      return { ...cached.tracker, flight: { ...cached.tracker.flight, scheduleAsOf: new Date(cached.fetched).toISOString() } };
    }
    if (cache.size >= 96) cache.delete(cache.keys().next().value);
    cache.set(url, { fetched: Date.now(), tracker });
    return tracker;
  }

  // Find the dated flight and any other matching legs, then return them in SkyPing’s format.
  return async function lookup(ident, date, selectedId) {
    const parts = /^([A-Z0-9]{2})(\d{1,4})$/.exec(ident);
    if (!parts) return [];
    const [, carrier, num] = parts;
    const [year, month, day] = date.split("-");
    const url = new URL(base + "/" + carrier + "/" + num);
    url.search = new URLSearchParams({ year, month: String(Number(month)), date: String(Number(day)) });
    if (selectedId) url.searchParams.set("flightId", selectedId);
    const tracker = await page(url.href);
    const records = [tracker.flight];
    // A ticket number can have several departures on the same day.
    if (!selectedId) {
      const legs = await Promise.allSettled(otherLegIds(tracker, date).map(id => {
        const leg = new URL(url);
        leg.searchParams.set("flightId", id);
        return page(leg.href);
      }));
      for (const result of legs) {
        if (result.status === "fulfilled") records.push(result.value.flight);
      }
      const failed = legs.find(result => result.status === "rejected");
      const hasDatedFlight = records.some(record => record?.schedule?.scheduledDeparture?.startsWith(date + "T"));
      if (failed && !hasDatedFlight) throw failed.reason;
    }
    return records
      .filter(flight => matchesRequest(flight, carrier, num, date, selectedId))
      .map(flight => formatFlight(flight, ident, date, url));
  };
}
