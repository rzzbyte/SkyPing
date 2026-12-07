// Read the dated flight records published with the public FlightStats tracker page.
const base = "https://www.flightstats.com/v2/flight-tracker";
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function airport(raw) {
  return { code: raw.iata || raw.fs, city: raw.city, name: raw.name, timezone: raw.timeZoneRegionName,
    gate: raw.gate || null, terminal: raw.terminal || null };
}

export function createScheduleLookup(fetchImpl) {
  const cache = new Map();
  const pending = new Map();

  async function fetchPage(url) {
    const response = await fetchImpl(url, { headers: { Accept: "text/html" }, signal: AbortSignal.timeout(6500) });
    if (!response.ok) throw Error("Schedule source unavailable");
    const html = await response.text();
    const state = html.match(/<script>\s*__NEXT_DATA__\s*=\s*([\s\S]*?);\s*__NEXT_LOADED_PAGES__/);
    const tracker = state && JSON.parse(state[1]).props.initialState.flightTracker;
    if (!tracker || !Object.hasOwn(tracker, "flight")) throw Error("Unreadable flight schedule");
    // Keep only the fields the room consumes, never the upstream track history.
    const flight = tracker.flight;
    if (flight?.positional) flight.positional = { flexTrack: { tailNumber: flight.positional.flexTrack?.tailNumber } };
    return tracker;
  }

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

  return async function lookup(ident, date, selectedId) {
    const parts = /^([A-Z0-9]{2})(\d{1,4})$/.exec(ident);
    if (!parts) return [];
    const [, carrier, num] = parts;
    const [year, month, day] = date.split("-");
    const url = new URL(base + "/" + carrier + "/" + num);
    url.search = new URLSearchParams({ year, month: String(+month), date: String(+day) });
    if (selectedId) url.searchParams.set("flightId", selectedId);
    const tracker = await page(url.href);
    const records = [tracker.flight];
    if (!selectedId && Array.isArray(tracker.otherDays)) {
      const list = tracker.otherDays.find(d => String(d.year) === year && d.date1 === day + "-" + months[+month - 1]);
      const ids = new Set((list?.flights || []).map(f => new URL(f.url, base).searchParams.get("flightId")));
      const others = [...ids].filter(id => /^\d+$/.test(id) && id !== String(tracker.flight?.flightId));
      const legs = await Promise.allSettled(others.map(id => {
        const leg = new URL(url);
        leg.searchParams.set("flightId", id);
        return page(leg.href);
      }));
      for (const result of legs) {
        if (result.status === "fulfilled") records.push(result.value.flight);
      }
      const failed = legs.find(result => result.status === "rejected");
      if (failed && !records.some(record => record?.schedule?.scheduledDeparture?.startsWith(date + "T"))) throw failed.reason;
    }
    return records.flatMap(f => {
      if (!f?.schedule || !f.departureAirport || !f.arrivalAirport) return [];
      const ticket = f.ticketHeader;
      if (ticket?.carrier?.fs !== carrier || String(ticket.flightNumber) !== num ||
          !String(f.schedule.scheduledDeparture).startsWith(date + "T") || !/^\d+$/.test(f.flightId) ||
          (selectedId && selectedId !== String(f.flightId))) return [];
      const s = f.schedule;
      const detail = new URL(url); detail.searchParams.set("flightId", f.flightId);
      const kind = s.estimatedActualArrivalTitle?.toLowerCase();
      return [{
        flightNumber: ident, flightDate: date, providerFlightId: `schedule:${date}:${ident}:${f.flightId}`,
        departureTime: s.scheduledDepartureUTC,
        ...(f.scheduleAsOf && { scheduleAsOf: f.scheduleAsOf }),
        actualDepartureTime: s.estimatedActualDepartureTitle === "Actual" ? s.estimatedActualDepartureUTC : null,
        arrival: s.estimatedActualArrivalUTC && ["actual", "estimated"].includes(kind)
          ? { time: s.estimatedActualArrivalUTC, kind } : { time: s.scheduledArrivalUTC, kind: "scheduled" },
        origin: airport(f.departureAirport), destination: airport(f.arrivalAirport),
        airlineStatus: f.status?.status || "Status unavailable", aircraftType: f.additionalFlightInfo?.equipment?.name || null,
        registration: f.positional?.flexTrack?.tailNumber || null, scheduleUrl: detail.href,
        position: null
      }];
    });
  };
}
