import { formatClockTime, formatFlightTime, getViewerTimeZone } from "./time.js";

const OWNER_STORAGE_KEY = "skyping.owner-rooms.v1";
const TRAVELER_STATUSES = ["Traveling", "Waiting for pickup", "Ready for pickup"];
const app = document.querySelector("#app");
let currentConfig;

const path = window.location.pathname.replace(/\/+$/, "") || "/";
const route = path === "/" ? { name: "home" }
  : path === "/explore" ? { name: "explore" }
    : path === "/rooms" ? { name: "rooms" }
      : path === "/rooms/new" ? { name: "new-room" }
        : /^\/room\/[A-Za-z0-9_-]{32,64}$/.test(path) ? { name: "room", shareId: path.split("/")[2] }
          : /^\/rooms\/[A-Za-z0-9_-]{32,64}\/edit$/.test(path) ? { name: "edit-room", shareId: path.split("/")[2] }
            : { name: "not-found" };


setActiveNavigation(route.name);
load().catch((error) => showPageError(error.message));

async function load() {
  const configResult = await api("/api/config");
  currentConfig = configResult.data;
  showModeBadge();

  if (route.name === "home") return renderHome();
  if (route.name === "explore") return renderExplore();
  if (route.name === "rooms") return renderRooms();
  if (route.name === "new-room") return renderRoomForm();
  if (route.name === "edit-room") return renderRoomForm(route.shareId);
  if (route.name === "room") return renderRoom(route.shareId);
  renderNotFound();
}

function setActiveNavigation(page) {
  document.querySelectorAll("[data-nav]").forEach((link) => {
    const active = (page === "explore" && link.dataset.nav === "explore")
      || (["rooms", "new-room", "edit-room"].includes(page) && link.dataset.nav === "rooms");
    if (active) link.setAttribute("aria-current", "page");
  });
}

function showModeBadge(mode = currentConfig.mode) {
  const badge = document.querySelector("#mode-badge");
  badge.hidden = false;
  badge.textContent = mode === "demo" ? "DEMO DATA" : "LIVE DATA";
  badge.classList.toggle("live-badge", mode !== "demo");
}

function renderHome() {
  app.innerHTML = `
    <section class="hero">
      <div class="hero-copy">
        <h1>Plan your <span>airport pickup.</span></h1>
        <p class="hero-intro">Share a flight’s latest update and a meeting spot with the person picking you up.</p>
        <div class="hero-actions">
          <a class="button button-primary" href="/explore">Explore flights <span aria-hidden="true">→</span></a>
          <a class="button button-quiet" href="/rooms">Open my flight rooms</a>
        </div>
        <p class="storage-note">Your rooms and owner access are saved in this browser. Clearing browser storage can remove your management access.</p>
      </div>
      <div class="hero-card" aria-label="Example shared flight update">
        <div class="hero-card-top"><span class="live-dot"></span><span>Example flight room</span><span class="plane-icon" aria-hidden="true">✈</span></div>
        <div class="route-display"><span>JFK</span><i aria-hidden="true"></i><span>LAX</span></div>
        <div class="route-cities"><span>New York</span><span>Los Angeles</span></div>
        <div class="hero-card-divider"></div>
        <div class="hero-card-data"><span><small>FLIGHT STATUS</small><strong>Airborne</strong></span><span><small>PICKUP PLAN</small><strong>Arrivals, door 4</strong></span></div>
        <div class="hero-card-footer"><span class="status-pill status-airborne"><span class="live-dot"></span> Traveling</span><span aria-hidden="true">↗</span></div>
      </div>
    </section>
    <section class="how-section">
      <div class="section-heading"><h2>How a flight room works</h2></div>
      <div class="steps-grid">
        <article class="step-card"><h3>Find the flight</h3><p>Look up a flight number and choose the aircraft you want to follow.</p></article>
        <article class="step-card"><h3>Make a room</h3><p>Add a pickup note and let your friends or family know what to expect.</p></article>
        <article class="step-card"><h3>Share the link</h3><p>Everyone sees the latest available flight details in their own time zone.</p></article>
      </div>
    </section>

  `;
}

async function renderExplore() {
  const receiver = currentConfig.mode === "adsb";
  const date = localDateToday();
  app.innerHTML = `
    <section class="page-heading"><div><p class="eyebrow">Find your flight</p><h1>Explore flights</h1><p>${receiver ? "Find your scheduled flight, even before boarding, or choose an aircraft recently seen near JFK." : "Search by flight number and date, then choose a departure."}</p></div></section>
    ${modeNote()}
    <form class="search-panel" id="search-form">
      <label class="field"><span>Flight number</span><input id="flight-number" name="flightNumber" type="text" inputmode="text" autocomplete="off" placeholder="e.g. AAL100" maxlength="9" required aria-describedby="search-hint"></label>
      <label class="field"><span>Departure date</span><input id="flight-date" name="date" type="date" value="${escapeHtml(date)}" required></label>
      <button class="button button-primary" type="submit"><span>Search flights</span><span aria-hidden="true">→</span></button>
      <p class="field-hint" id="search-hint">${receiver ? "Enter a radio callsign such as UAL215, or an airline number such as UA215." : "Multiple departures with the same number are listed separately."}</p>
    </form>
    ${receiver ? '<div id="nearby" class="nearby" aria-live="polite">Checking receiver coverage near JFK…</div>' : ""}
    <div id="search-status" class="screen-reader-only" role="status" aria-live="polite"></div>
    <section id="flight-results" class="results-section" aria-label="Flight search results"></section>
  `;
  document.querySelector("#search-form").addEventListener("submit", searchFlights);
  const query = new URLSearchParams(window.location.search);
  if (query.has("flightNumber")) {
    document.querySelector("#flight-number").value = query.get("flightNumber");
    if (/^\d{4}-\d{2}-\d{2}$/.test(query.get("date"))) document.querySelector("#flight-date").value = query.get("date");
    document.querySelector("#search-form").requestSubmit();
  }
  if (receiver) {
    const nearby = document.querySelector("#nearby");
    try {
      const { data } = await api("/api/flights/nearby");
      nearby.textContent = data.length ? "Seen near JFK" : "No recent airline positions near JFK. You can still search by callsign.";
      for (const callsign of data) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button button-outline button-small";
        button.textContent = callsign;
        button.addEventListener("click", () => {
          document.querySelector("#flight-number").value = callsign;
          document.querySelector("#flight-date").value = localDateToday();
          document.querySelector("#search-form").requestSubmit();
        });
        nearby.append(button);
      }
    } catch (error) { nearby.textContent = error.message; }
  }
  if (currentConfig.mode === "demo") {
    document.querySelector("#flight-number").value = "AAL100";
    await searchFlights(new Event("submit"));
  }
}

async function searchFlights(event) {
  event.preventDefault();
  const form = document.querySelector("#search-form");
  const results = document.querySelector("#flight-results");
  const status = document.querySelector("#search-status");
  if (!form.reportValidity()) return;

  const formData = new FormData(form);
  const flightNumber = String(formData.get("flightNumber")).trim().toUpperCase();
  const date = String(formData.get("date"));
  history.replaceState(null, "", "/explore?" + new URLSearchParams({ flightNumber, date }));
  results.innerHTML = `<p class="inline-loading"><span class="spinner" aria-hidden="true"></span>Finding available flights…</p>`;
  status.textContent = "Searching for flights.";
  form.querySelector("button").disabled = true;
  try {
    const result = await api(`/api/flights?flightNumber=${encodeURIComponent(flightNumber)}&date=${encodeURIComponent(date)}`);
    const flights = result.data.flights.map((flight) => ({ ...flight, flightDate: date }));
    status.textContent = `${flights.length} flight${flights.length === 1 ? "" : "s"} found.`;
    if (!flights.length) {
      results.innerHTML = `<div class="empty-state"><span class="empty-icon" aria-hidden="true">⌕</span><h2>No matching flights found</h2><p>${currentConfig.mode === "adsb" ? "No matching departure or aircraft observation was found. Check the flight number and local departure date." : "Check the flight number and date, or try another date."}</p></div>`;
      return;
    }
    results.innerHTML = `<div class="results-heading"><div><p class="eyebrow">Available instances</p><h2>${flights.length} flight${flights.length === 1 ? "" : "s"} found for ${escapeHtml(flightNumber)}</h2></div><span class="result-date">${escapeHtml(formatDateOnly(date))}</span></div><div class="flight-list">${flights.map((flight, index) => flightCard(flight, index)).join("")}</div>`;
    results.querySelectorAll("[data-weather]").forEach((button) => {
      button.addEventListener("click", async () => {
        const output = button.nextElementSibling;
        button.disabled = true;
        output.textContent = "Checking airport weather…";
        try {
          const { data } = await api(`/api/weather/${encodeURIComponent(button.dataset.weather)}`);
          output.textContent = data
            ? `NOAA · ${data.station} · ${formatFlightTime(data.time)} · ${data.temperature ?? "—"} °C · Wind ${data.wind ?? "—"} kt`
            : "No recent observation is available at this airport.";
        } catch (error) {
          output.textContent = error.message;
        } finally {
          button.disabled = false;
        }
      });
    });
    results.querySelectorAll("[data-select-flight]").forEach((button) => {
      button.addEventListener("click", () => {
        const index = Number(button.dataset.selectFlight);
        const selected = flights[index];
        sessionStorage.setItem("skyping.selected-flight", JSON.stringify(selected));
        window.location.assign("/rooms/new");
      });
    });
  } catch (error) {
    results.innerHTML = `<div class="notice notice-error" role="alert"><strong>Search could not be completed.</strong><p>${escapeHtml(error.message)}</p><p>Please try again. SkyPing does not replace a failed live search with demo data.</p></div>`;
    status.textContent = "Flight search failed.";
  } finally {
    form.querySelector("button").disabled = false;
  }
}

function positionText(flight) {
  const pos = flight.position;
  if (!pos) return "Position unavailable";
  const parts = [pos.latitude.toFixed(3) + ", " + pos.longitude.toFixed(3)];
  if (pos.altitudeHundredsOfFeet != null) parts.push(Math.round(pos.altitudeHundredsOfFeet * 100).toLocaleString() + " ft");
  if (pos.groundspeedKnots != null) parts.push(pos.groundspeedKnots + " kt");
  return parts.join(" · ");
}

function boardingDetails(flight, showTime = false) {
  if (!flight.scheduleUrl) return "";
  const airportDetails = [flight.origin.terminal && "Terminal " + flight.origin.terminal,
    flight.origin.gate ? "Gate " + flight.origin.gate : "Gate unavailable"].filter(Boolean).join(" · ");
  return `<p><strong>Departure</strong> · ${showTime ? escapeHtml(formatFlightTime(flight.departureTime, flight.origin.timezone)) + " · " : ""} ${escapeHtml(airportDetails)}</p>
    <p class="small-copy"><a href="${escapeHtml(flight.scheduleUrl)}" target="_blank" rel="noreferrer">FlightStats schedule and status</a></p>`;
}

function flightCard(flight, index) {
  const origin = flight.origin || {};
  const destination = flight.destination || {};
  return `
    <article class="flight-card">
      <div class="flight-card-main">
        <div class="flight-card-line"><span class="flight-code">${escapeHtml(flight.flightNumber)}</span><span class="status-pill ${statusClass(flight.airlineStatus)}">${escapeHtml(flight.airlineStatus)}</span></div>
        ${flight.providerFlightId.startsWith("adsb:") ? `<h2>${escapeHtml(flight.aircraftType || "Aircraft")} · Receiver observation</h2><p>${escapeHtml(positionText(flight))}</p><p class="small-copy">Route and arrival time unavailable from this feed.</p>` : `        <div class="route-display route-display-small"><span>${escapeHtml(origin.code || "—")}</span><i aria-hidden="true"></i><span>${escapeHtml(destination.code || "—")}</span></div>
        <div class="route-cities"><span>${escapeHtml(origin.city || origin.name || "Origin unavailable")}</span><span>${escapeHtml(destination.city || destination.name || "Destination unavailable")}</span></div>
        <div class="flight-times"><span><small>DEPARTURE · ${escapeHtml(origin.timezone || "time zone unavailable")}</small><strong>${escapeHtml(formatFlightTime(flight.departureTime, origin.timezone || "UTC"))}</strong></span><span><small>${escapeHtml(arrivalKindLabel(flight.arrival))} · ${escapeHtml(destination.timezone || "time zone unavailable")}</small><strong>${escapeHtml(formatFlightTime(flight.arrival?.time, destination.timezone || "UTC"))}</strong></span></div>`}
        ${boardingDetails(flight)}
        ${destination.station ? `<div class="airport-weather"><button class="text-button" type="button" data-weather="${escapeHtml(destination.station)}">Current weather at ${escapeHtml(destination.code)}</button><p role="status"></p></div>` : currentConfig.mode === "adsb" ? `<div class="airport-weather"><button class="text-button" type="button" data-weather="KJFK">Check JFK area weather</button><p role="status"></p></div>` : ""}
        ${flight.position ? `<p class="position-hint"><span class="live-dot"></span> Latest reported position available · ${escapeHtml(formatClockTime(flight.position.timestamp))}</p>` : `<p class="position-hint muted-copy">No reported position available for this flight.</p>`}
      </div>
      <div class="flight-card-action"><span class="instance-label">Flight instance ${index + 1}</span><button class="button button-outline" type="button" data-select-flight="${index}">Create a room <span aria-hidden="true">→</span></button></div>
    </article>
  `;
}

async function renderRooms() {
  app.innerHTML = `
    <section class="page-heading page-heading-row"><div><p class="eyebrow">Your saved trips</p><h1>My flight rooms</h1><p>Room management is tied to this browser. Keep a copy of each share link somewhere safe.</p></div><a class="button button-primary" href="/explore">Create a room <span aria-hidden="true">→</span></a></section>
    ${modeNote()}
    <div id="rooms-list" class="room-list" aria-live="polite"><p class="inline-loading"><span class="spinner" aria-hidden="true"></span>Loading your rooms…</p></div>
  `;
  const container = document.querySelector("#rooms-list");
  const owners = readOwnerReferences();
  if (!owners.length) {
    container.innerHTML = `<div class="empty-state"><span class="empty-icon" aria-hidden="true">✈</span><h2>Your flight rooms will appear here</h2><p>Create a room after choosing a flight. Its owner key stays in this browser, so management access can be lost if browser storage is cleared.</p><a class="button button-primary" href="/explore">Explore flights</a></div>`;
    return;
  }
  const rooms = await Promise.all(owners.map(async (owner) => {
    try {
      const { data } = await api(`/api/rooms/${encodeURIComponent(owner.shareId)}/owner`, {
        headers: { Authorization: `Bearer ${owner.credential}` }
      });
      return { owner, room: data.room };
    } catch (error) {
      return { owner, error };
    }
  }));
  const active = rooms.filter((item) => item.room);
  container.innerHTML = active.map(({ room }) => roomListCard(room)).join("")
    + rooms.filter((item) => item.error).map(({ owner }) => `<div class="notice notice-warning"><strong>A saved room could not be opened.</strong><p>Its owner credential may have been cleared or the room may have been deleted. <button class="text-button" type="button" data-forget="${escapeHtml(owner.shareId)}">Remove this local reference</button></p></div>`).join("");
  container.querySelectorAll("[data-delete-room]").forEach((button) => {
    button.addEventListener("click", () => deleteRoom(button.dataset.deleteRoom));
  });
  container.querySelectorAll("[data-share-room]").forEach((button) => {
    button.addEventListener("click", () => shareRoom(button.dataset.shareRoom, button));
  });
  container.querySelectorAll("[data-forget]").forEach((button) => {
    button.addEventListener("click", () => {
      removeOwnerReference(button.dataset.forget);
      renderRooms();
    });
  });
}

function roomListCard(room) {
  return `
    <article class="room-list-card">
      <div class="room-list-copy"><p class="eyebrow">${escapeHtml(room.flightNumber)} · ${escapeHtml(formatDateOnly(room.flightDate))}</p><h2><a href="/room/${encodeURIComponent(room.shareId)}">${escapeHtml(room.title)}</a></h2>
        <div class="room-route">${room.providerFlightId.startsWith("adsb:") ? "ADS-B observation " : `<span>${escapeHtml(room.flight.origin?.code || "—")}</span><i aria-hidden="true">→</i><span>${escapeHtml(room.flight.destination?.code || "—")}</span>`}<span class="status-pill ${statusClass(room.flight.airlineStatus)}">${escapeHtml(room.flight.airlineStatus)}</span></div>
        <p class="small-copy">Pickup: ${escapeHtml(room.travelerStatus)}</p></div>
      <div class="room-list-actions"><a class="button button-outline button-small" href="/room/${encodeURIComponent(room.shareId)}">Open room</a><a class="button button-quiet button-small" href="/rooms/${encodeURIComponent(room.shareId)}/edit">Edit</a><button class="button button-quiet button-small" type="button" data-share-room="${escapeHtml(room.shareId)}">Share</button><button class="button button-danger-quiet button-small" type="button" data-delete-room="${escapeHtml(room.shareId)}">Delete</button></div>
    </article>
  `;
}

async function renderRoomForm(shareId) {
  const editing = Boolean(shareId);
  let room = null;
  let selectedFlight = null;
  if (editing) {
    const owner = getOwnerReference(shareId);
    if (!owner) {
      app.innerHTML = `<div class="empty-state"><h1>Owner access not found</h1><p>This browser does not have the credential for this room. Ask the room creator to manage it from their browser.</p><a class="button button-outline" href="/room/${encodeURIComponent(shareId)}">View the shared room</a></div>`;
      return;
    }
    try {
      ({ data: { room } } = await api(`/api/rooms/${encodeURIComponent(shareId)}/owner`, {
        headers: { Authorization: `Bearer ${owner.credential}` }
      }));
    } catch (error) {
      app.innerHTML = `<div class="notice notice-error" role="alert"><h1>Could not open the editor</h1><p>${escapeHtml(error.message)}</p><a class="button button-outline" href="/room/${encodeURIComponent(shareId)}">View the shared room</a></div>`;
      return;
    }
  } else {
    try {
      selectedFlight = JSON.parse(sessionStorage.getItem("skyping.selected-flight") || "null");
    } catch {
      selectedFlight = null;
    }
    if (!selectedFlight) {
      app.innerHTML = `<div class="empty-state"><h1>Choose a flight first</h1><p>Search for a flight and choose an exact departure before creating a room.</p><a class="button button-primary" href="/explore">Explore flights</a></div>`;
      return;
    }
  }

  const flight = room?.flight || selectedFlight;
  const owner = editing ? getOwnerReference(shareId) : null;
  app.innerHTML = `
    <section class="page-heading"><div><p class="eyebrow">${editing ? "Room settings" : "A shared place for the trip"}</p><h1>${editing ? "Edit flight room" : "Create a flight room"}</h1><p>${editing ? "Update the room details your guests see." : "Choose a title and pickup plan. You can share the room once it is created."}</p></div></section>
    <div class="form-layout">
      <form class="editor-form" id="room-form">
        <label class="field"><span>Room title</span><input name="title" type="text" maxlength="80" required value="${escapeHtml(room?.title || `${flight.flightNumber} flight`)}" aria-describedby="title-hint"><small id="title-hint">Up to 80 characters. Visible to everyone with the share link.</small></label>
        <label class="field"><span>Pickup note</span><textarea name="pickupNote" maxlength="280" rows="4" placeholder="Where should your pickup meet you?">${escapeHtml(room?.pickupNote || "")}</textarea><small>Up to 280 characters. Shared with everyone viewing the room.</small></label>
        <label class="field"><span>Traveler status</span><select name="travelerStatus">${TRAVELER_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${status === (room?.travelerStatus || "Traveling") ? "selected" : ""}>${escapeHtml(status)}</option>`).join("")}</select><small>This is your pickup status, separate from the airline flight status.</small></label>
        <div id="form-message" aria-live="polite"></div>
        <div class="form-actions"><button class="button button-primary" type="submit">${editing ? "Save changes" : "Create flight room"}</button><a class="button button-quiet" href="${editing ? `/room/${encodeURIComponent(shareId)}` : "/explore"}">Cancel</a></div>
        <p class="storage-note">Owner access is kept in this browser only. Clearing its storage can permanently remove your management access.</p>
      </form>
      <aside class="flight-summary-card"><p class="eyebrow">Selected flight</p><h2>${escapeHtml(flight.flightNumber)}</h2>${flight.providerFlightId.startsWith("adsb:") ? `<p>${escapeHtml(positionText(flight))}</p>` : `<div class="summary-route"><span>${escapeHtml(flight.origin?.code || "—")}</span><span aria-hidden="true">→</span><span>${escapeHtml(flight.destination?.code || "—")}</span></div><p>${escapeHtml(flight.origin?.city || flight.origin?.name || "Origin unavailable")} to ${escapeHtml(flight.destination?.city || flight.destination?.name || "Destination unavailable")}</p>`}<p><strong>Date</strong><br>${escapeHtml(formatDateOnly(room?.flightDate || flight.flightDate))}</p><p><strong>Airline status</strong><br><span class="status-pill ${statusClass(flight.airlineStatus)}">${escapeHtml(flight.airlineStatus)}</span></p><p class="small-copy">Flight identity is fixed for this room. Only its title, note, and traveler status can be edited.</p></aside>
    </div>
    ${modeNote()}
  `;

  document.querySelector("#room-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const message = document.querySelector("#form-message");
    if (!form.reportValidity()) return;
    if (!editing && !canStoreOwnerReferences()) {
      message.innerHTML = `<p class="notice notice-error" role="alert">Browser storage is unavailable. Enable storage before creating a room so you can keep owner access.</p>`;
      return;
    }
    const values = Object.fromEntries(new FormData(form));
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    message.innerHTML = `<p class="inline-loading"><span class="spinner" aria-hidden="true"></span>${editing ? "Saving changes…" : "Creating your room…"}</p>`;
    try {
      if (editing) {
        const result = await api(`/api/rooms/${encodeURIComponent(shareId)}`, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${owner.credential}` },
          body: JSON.stringify(values)
        });
        window.location.assign(`/room/${encodeURIComponent(result.data.room.shareId)}`);
      } else {
        const result = await api("/api/rooms", {
          method: "POST",
          body: JSON.stringify({ flight: selectedFlight, ...values })
        });
        saveOwnerReference(result.data.room.shareId, result.data.ownerCredential);
        sessionStorage.removeItem("skyping.selected-flight");
        window.location.assign(`/room/${encodeURIComponent(result.data.room.shareId)}`);
      }
    } catch (error) {
      message.innerHTML = `<p class="notice notice-error" role="alert">${escapeHtml(error.message)}</p>`;
      submit.disabled = false;
    }
  });
}

async function renderRoom(shareId) {
  app.innerHTML = `<p class="inline-loading"><span class="spinner" aria-hidden="true"></span>Loading this flight room…</p>`;
  try {
    const result = await api(`/api/rooms/${encodeURIComponent(shareId)}`);
    displayRoom(result.data, shareId);
    setInterval(() => {
      if (!document.hidden && !document.querySelector("#refresh-room")?.disabled) refreshRoom(shareId, false);
    }, Math.max(60, currentConfig.refreshSeconds) * 1000);
  } catch (error) {
    app.innerHTML = `<div class="empty-state"><span class="empty-icon" aria-hidden="true">!</span><h1>This flight room is unavailable</h1><p>${escapeHtml(error.message)}</p><a class="button button-outline" href="/explore">Explore flights</a></div>`;
  }
}

function displayRoom({ room, tracking }, shareId) {
  const flight = tracking.data || room.flight;
  const origin = flight.origin || room.flight.origin || {};
  const destination = flight.destination || room.flight.destination || {};
  const receiver = flight.providerFlightId.startsWith("adsb:");
  showModeBadge(flight.demoFixture ? "demo" : receiver ? "adsb" : "live");
  const arrival = flight.arrival || null;
  const arrivalLocal = formatFlightTime(arrival?.time, getViewerTimeZone());
  const arrivalDestination = formatFlightTime(arrival?.time, destination.timezone || "UTC");
  const owner = getOwnerReference(shareId);
  app.innerHTML = `
    <div class="room-detail-top"><a class="back-link" href="${owner ? "/rooms" : "/explore"}">← ${owner ? "My flight rooms" : "Explore flights"}</a><div class="room-detail-tools">${owner ? `<a class="button button-outline button-small" href="/rooms/${encodeURIComponent(shareId)}/edit">Edit room</a>` : ""}<button class="button button-primary button-small" id="share-room" type="button">Copy share link</button><button class="button button-quiet button-small" id="refresh-room" type="button"><span aria-hidden="true">↻</span> Refresh</button></div></div>
    <section class="room-hero">
      <div><p class="eyebrow">Shared flight room · ${escapeHtml(formatDateOnly(room.flightDate))}</p><h1>${escapeHtml(room.title)}</h1><p class="room-hero-subtitle">${escapeHtml(room.flightNumber)} <span aria-hidden="true">·</span> ${receiver ? "ADS-B receiver tracking" : `${escapeHtml(origin.city || origin.name || origin.code || "Origin unavailable")} to ${escapeHtml(destination.city || destination.name || destination.code || "Destination unavailable")}`}</p></div>
      <div class="room-statuses"><span class="status-pill ${statusClass(flight.airlineStatus)}">${escapeHtml(flight.airlineStatus)}</span><span class="traveler-pill"><span class="status-dot"></span>${escapeHtml(room.travelerStatus)}</span></div>
    </section>
    ${flight.demoFixture ? `<div class="notice notice-demo"><strong>DEMO DATA</strong><span>This is a deterministic example, not a live aircraft report.</span></div>` : ""}
    ${tracking.stale ? `<div class="notice notice-warning" role="status"><strong>Showing saved flight data</strong><span>${escapeHtml(tracking.warning || "The latest refresh failed. Showing the last successful data.")}</span></div>` : ""}
    <section class="pickup-section"><div><h2>Pickup plan</h2><p>${room.pickupNote ? escapeHtml(room.pickupNote) : "No pickup note has been added yet."}</p></div>${owner ? `<a class="button button-outline" href="/rooms/${encodeURIComponent(shareId)}/edit">Edit pickup plan</a>` : ""}</section>
    ${boardingDetails(flight, true)}
    <div class="room-metrics">
      <article class="metric-card arrival-metric"><span class="metric-label">${escapeHtml(arrivalKindLabel(arrival))}</span><strong>${escapeHtml(arrivalLocal)}</strong><small>${receiver ? "ROUTE AND ETA UNAVAILABLE FROM THIS FEED" : "YOUR LOCAL TIME · " + escapeHtml(getViewerTimeZone())}</small>${arrival?.time && destination.timezone ? `<span class="destination-time">Destination time: ${escapeHtml(arrivalDestination)} · ${escapeHtml(destination.timezone)}</span>` : ""}</article>
      <article class="metric-card"><span class="metric-label">Flight status</span><strong>${escapeHtml(flight.airlineStatus || "Unavailable")}</strong><small>${receiver ? "RECEIVER OBSERVATION" : "AIRLINE FLIGHT STATUS"}</small></article>
      <article class="metric-card"><span class="metric-label">Traveler status</span><strong>${escapeHtml(room.travelerStatus)}</strong><small>PICKUP COORDINATION</small></article>
    </div>
    <section class="tracking-section"><div class="section-heading section-heading-row"><div><p class="eyebrow">Latest available position</p><h2>Flight tracking</h2></div><p class="refresh-meta">Last refresh: <time datetime="${escapeHtml(tracking.fetchedAt)}">${escapeHtml(formatFlightTime(tracking.fetchedAt))}</time></p></div>
      ${flight.position ? `<div class="position-summary"><span><strong>${escapeHtml(flight.position.latitude.toFixed(3))}, ${escapeHtml(flight.position.longitude.toFixed(3))}</strong><small>Reported ${escapeHtml(formatFlightTime(flight.position.timestamp))}</small></span><span>${flight.position.altitudeHundredsOfFeet == null ? "" : `<strong>${escapeHtml(Math.round(flight.position.altitudeHundredsOfFeet * 100).toLocaleString())} ft</strong><small>Reported altitude</small>`}</span><span>${flight.position.groundspeedKnots == null ? "" : `<strong>${escapeHtml(String(flight.position.groundspeedKnots))} kt</strong><small>Reported ground speed</small>`}</span></div><div class="map-frame"><div id="flight-map" aria-label="Map showing the latest reported aircraft position"></div><p class="map-attribution">Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a></p></div>` : `<div class="no-position"><div class="no-position-icon" aria-hidden="true">⌖</div><div><h3>No reported position available</h3><p>${escapeHtml(noPositionMessage(flight.airlineStatus))} Flight details and arrival estimates are shown when available.</p></div></div>`}
    </section>
    <p id="refresh-message" class="refresh-message" aria-live="polite"></p>
    <p class="disclaimer">${flight.demoFixture ? "Classroom example flight." : receiver || flight.scheduleUrl ? adsbCredit() : "Flight data from FlightAware AeroAPI."} ${tracking.stale ? "The data shown above may be out of date." : ""}</p>
  `;
  document.querySelector("#share-room").addEventListener("click", (event) => shareRoom(shareId, event.currentTarget));
  document.querySelector("#refresh-room").addEventListener("click", () => refreshRoom(shareId, true));
  if (flight.position) renderMap(flight.position);
}

async function refreshRoom(shareId, showMessage) {
  const button = document.querySelector("#refresh-room");
  const message = document.querySelector("#refresh-message");
  if (button) button.disabled = true;
  if (showMessage && message) message.textContent = "Checking for updated flight data…";
  try {
    const result = await api(`/api/rooms/${encodeURIComponent(shareId)}/refresh`, { method: "POST" });
    displayRoom(result.data, shareId);
    if (showMessage) document.querySelector("#refresh-message").textContent = result.data.tracking.stale
      ? "The latest update could not be fetched; the last successful report is still shown."
      : "Flight details are up to date with the latest available report.";
  } catch (error) {
    if (showMessage && message) message.textContent = error.message;
    if (!showMessage) return;
  } finally {
    const newButton = document.querySelector("#refresh-room");
    if (newButton) newButton.disabled = false;
  }
}

function renderMap(position) {
  const container = document.querySelector("#flight-map");
  if (!container) return;
  if (!window.L) {
    container.innerHTML = `<p class="map-fallback">The map could not load. The latest reported coordinates are listed above.</p>`;
    return;
  }
  try {
    const map = window.L.map(container, { scrollWheelZoom: false }).setView([position.latitude, position.longitude], 6);
    const tiles = window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
    }).addTo(map);
    tiles.once("tileerror", () => {
      const note = document.createElement("p");
      note.className = "map-warning";
      note.textContent = "Map tiles unavailable. Use the reported coordinates above.";
      container.after(note);
    });
    window.L.marker([position.latitude, position.longitude]).addTo(map).bindPopup("Latest reported position");
  } catch {
    container.innerHTML = `<p class="map-fallback">The map is unavailable right now. The latest reported coordinates are listed above.</p>`;
  }
}

async function deleteRoom(shareId) {
  if (!window.confirm("Delete this flight room? Anyone with its link will no longer be able to view it.")) return;
  const owner = getOwnerReference(shareId);
  if (!owner) return;
  try {
    await api(`/api/rooms/${encodeURIComponent(shareId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${owner.credential}` }
    });
    removeOwnerReference(shareId);
    await renderRooms();
  } catch (error) {
    window.alert(`The room could not be deleted: ${error.message}`);
  }
}

async function shareRoom(shareId, button) {
  const link = `${window.location.origin}/room/${encodeURIComponent(shareId)}`;
  try {
    await navigator.clipboard.writeText(link);
    button.textContent = "Link copied";
    document.querySelector("#action-status").textContent = "View-only link copied.";
  } catch {
    window.prompt("Copy this view-only share link:", link);
  }
}

function readOwnerReferences() {
  try {
    const parsed = JSON.parse(localStorage.getItem(OWNER_STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.shareId === "string" && typeof item.credential === "string") : [];
  } catch {
    return [];
  }
}

function getOwnerReference(shareId) {
  return readOwnerReferences().find((item) => item.shareId === shareId) || null;
}

function saveOwnerReference(shareId, credential) {
  const references = readOwnerReferences().filter((item) => item.shareId !== shareId);
  references.push({ shareId, credential });
  localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(references));
}

function removeOwnerReference(shareId) {
  const references = readOwnerReferences().filter((item) => item.shareId !== shareId);
  localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(references));
}

function canStoreOwnerReferences() {
  try {
    const key = "skyping.storage-check";
    localStorage.setItem(key, "ok");
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

async function api(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers
      }
    });
  } catch {
    throw new Error("Could not reach SkyPing. Check your connection and try again.");
  }
  if (response.status === 204) return { data: null };
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("SkyPing returned an unreadable response. Please try again.");
  }
  if (!response.ok) throw new Error(body.error?.message || "SkyPing could not complete that request.");
  return body;
}

function adsbCredit() {
  return 'Aircraft observations from <a href="https://adsb.lol/">ADS-B.lol</a> · <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL</a>';
}

function modeNote() {
  if (currentConfig.mode === "adsb") return `<div class="notice notice-live"><strong>LIVE FLIGHT DATA</strong><span>Schedules from FlightStats · ${adsbCredit()}</span></div>`;
  return currentConfig.mode === "demo"
    ? `<div class="notice notice-demo"><strong>DEMO MODE</strong><span>Example flight data is clearly labeled and is not live aircraft tracking.</span></div>`
    : `<div class="notice notice-live"><strong>FLIGHTAWARE AEROAPI</strong><span>Live flight data depends on your configured AeroAPI access and current provider availability.</span></div>`;
}

function statusClass(status = "") {
  const lower = status.toLowerCase();
  if (lower.includes("cancel")) return "status-canceled";
  if (lower.includes("land") || lower.includes("complete") || lower.includes("arriv")) return "status-landed";
  if (lower.includes("air") || lower.includes("route")) return "status-airborne";
  return "status-scheduled";
}

function arrivalKindLabel(arrival) {
  if (!arrival?.time) return "Arrival estimate unavailable";
  if (arrival.kind === "actual") return "Actual arrival";
  if (arrival.kind === "estimated") return "Estimated arrival";
  return "Scheduled arrival";
}

function noPositionMessage(status) {
  if (status === "Canceled") return "This flight has been canceled, so an aircraft position is not expected.";
  if (status === "Landed") return "The selected provider has not reported a recent position for this flight.";
  return "The selected provider has not reported a location for this flight.";
}

function formatDateOnly(value) {
  if (!value) return "Date unavailable";
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date)
    : "Date unavailable";
}

function localDateToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function showPageError(message) {
  app.innerHTML = `<div class="notice notice-error" role="alert"><h1>SkyPing could not load this page</h1><p>${escapeHtml(message)}</p><a class="button button-outline" href="/">Return home</a></div>`;
}

function renderNotFound() {
  app.innerHTML = `<div class="empty-state"><span class="empty-icon" aria-hidden="true">?</span><h1>Page not found</h1><p>This SkyPing page does not exist or its link is incomplete.</p><a class="button button-primary" href="/">Go to SkyPing home</a></div>`;
}
