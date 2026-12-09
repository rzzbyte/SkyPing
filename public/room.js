// Shared room page. Guests can read and refresh the pickup plan. Owners also see edit controls.
import { api, app, adsbCredit, escapeHtml, showModeBadge, showSuccess } from "./page.js";
import { boardingDetails, destinationWeather, bindWeatherButtons, coordinatesText, statusClass, arrivalKindLabel } from "./flight-details.js";
import { clearFlightMaps, renderFlightMap } from "./flight-map.js";
import { getOwnerReference, shareRoom } from "./room-access.js";
import { formatDateOnly, formatFlightTime, getViewerTimeZone } from "./time.js";

// Load the shared room by its link and schedule tracking refreshes.
export async function renderRoom(shareId, refreshSeconds) {
  app.innerHTML = `<p class="inline-loading"><span class="spinner" aria-hidden="true"></span>Loading this flight room…</p>`;
  try {
    const result = await api(`/api/rooms/${encodeURIComponent(shareId)}`);
    displayRoom(result.data, shareId);
    setInterval(() => {
      if (!document.hidden && !document.querySelector("#refresh-room")?.disabled) refreshRoom(shareId, false);
    }, Math.max(60, refreshSeconds) * 1000);
  } catch (error) {
    app.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon" aria-hidden="true">!</span>
        <h1>This flight room is unavailable</h1>
        <p>${escapeHtml(error.message)}</p>
        <a class="button button-outline" href="/explore">Explore flights</a>
      </div>`;
  }
}

// Fill the room page with the saved pickup plan and the latest available tracking report.
function displayRoom({ room, tracking }, shareId) {
  clearFlightMaps();
  const flight = tracking.data || room.flight;
  const origin = flight.origin || room.flight.origin || {};
  const destination = flight.destination || room.flight.destination || {};
  const receiver = flight.providerFlightId.startsWith("adsb:");
  showModeBadge(flight.demoFixture ? "demo" : "live");
  const arrival = flight.arrival || null;
  const arrivalLocal = formatFlightTime(arrival?.time, getViewerTimeZone());
  const arrivalDestination = formatFlightTime(arrival?.time, destination.timezone || "UTC");
  const owner = getOwnerReference(shareId);
  const editUrl = `/rooms/${encodeURIComponent(shareId)}/edit`;
  const originName = origin.city || origin.name || origin.code || "Origin unavailable";
  const destinationName = destination.city || destination.name || destination.code || "Destination unavailable";
  const route = receiver ? "ADS-B receiver tracking" : originName + " to " + destinationName;

  app.innerHTML = `
    <div class="room-detail-top">
      <a class="back-link" href="${owner ? "/rooms" : "/explore"}">← ${owner ? "My flight rooms" : "Explore flights"}</a>
      <div class="room-detail-tools">
        ${owner ? `<a class="button button-outline button-small" href="${editUrl}">Edit room</a>` : ""}
        <button class="button button-primary button-small" id="share-room" type="button">Copy share link</button>
        <button class="button button-quiet button-small" id="refresh-room" type="button"><span aria-hidden="true">↻</span> Refresh</button>
      </div>
    </div>
    <section class="room-hero">
      <div>
        <p class="eyebrow">Shared flight room · ${escapeHtml(formatDateOnly(room.flightDate))}</p>
        <h1>${escapeHtml(room.title)}</h1>
        <p class="room-hero-subtitle">${escapeHtml(room.flightNumber)} <span aria-hidden="true">·</span> ${escapeHtml(route)}</p>
      </div>
      <div class="room-statuses">
        <span class="status-pill ${statusClass(flight.airlineStatus)}">${escapeHtml(flight.airlineStatus)}</span>
        <span class="traveler-pill"><span class="status-dot"></span>${escapeHtml(room.travelerStatus)}</span>
      </div>
    </section>
    ${flight.demoFixture ? `<div class="notice notice-demo"><strong>DEMO DATA</strong><span>This is a deterministic example, not a live aircraft report.</span></div>` : ""}
    ${tracking.stale ? `<div class="notice notice-warning" role="status"><strong>Showing saved flight data</strong><span>${escapeHtml(tracking.warning || "The latest refresh failed. Showing the last successful data.")}</span></div>` : ""}
    <section class="pickup-section">
      <div><h2>Pickup plan</h2><p>${escapeHtml(room.pickupNote || "No pickup note has been added yet.")}</p></div>
      ${owner ? `<a class="button button-outline" href="${editUrl}">Edit pickup plan</a>` : ""}
    </section>
    ${boardingDetails(flight, true)}
    ${destinationWeather(destination)}
    <div class="room-metrics">
      <article class="metric-card arrival-metric">
        <span class="metric-label">${escapeHtml(arrivalKindLabel(arrival))}</span>
        <strong>${escapeHtml(arrivalLocal)}</strong>
        <small>${receiver ? "ROUTE AND ETA UNAVAILABLE FROM THIS FEED" : "YOUR LOCAL TIME · " + escapeHtml(getViewerTimeZone())}</small>
        ${arrival?.time && destination.timezone ? `<span class="destination-time">Destination time: ${escapeHtml(arrivalDestination)} · ${escapeHtml(destination.timezone)}</span>` : ""}
      </article>
      <article class="metric-card">
        <span class="metric-label">Flight status</span>
        <strong>${escapeHtml(flight.airlineStatus || "Unavailable")}</strong>
        <small>${receiver ? "RECEIVER OBSERVATION" : "AIRLINE FLIGHT STATUS"}</small>
      </article>
      <article class="metric-card">
        <span class="metric-label">Traveler status</span>
        <strong>${escapeHtml(room.travelerStatus)}</strong>
        <small>PICKUP COORDINATION</small>
      </article>
    </div>
    <section class="tracking-section">
      <div class="section-heading section-heading-row">
        <div><p class="eyebrow">Latest available position</p><h2>Flight tracking</h2></div>
        <p class="refresh-meta">Last refresh: <time datetime="${escapeHtml(tracking.fetchedAt)}">${escapeHtml(formatFlightTime(tracking.fetchedAt))}</time></p>
      </div>
      ${positionSummary(flight.position)}
      <div class="flight-tracker" aria-label="Route and flight progress"></div>
    </section>
    <p id="refresh-message" class="refresh-message" aria-live="polite"></p>
    <p class="disclaimer">${dataSource(flight, receiver)} ${tracking.stale ? "The data shown above may be out of date." : ""}</p>
  `;
  if (owner && ["#created", "#updated"].includes(location.hash)) {
    showSuccess(location.hash === "#created" ? "Flight room created." : "Changes saved.");
    history.replaceState(null, "", location.pathname + location.search);
  }
  document.querySelector("#share-room").addEventListener("click", (event) => shareRoom(shareId, event.currentTarget));
  document.querySelector("#refresh-room").addEventListener("click", () => refreshRoom(shareId, true));
  bindWeatherButtons(app);
  renderFlightMap(app.querySelector(".flight-tracker"), flight, tracking.stale ? Date.parse(tracking.fetchedAt) : Date.now());
}

// Request the current room report and update the page when it arrives.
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
  } finally {
    const newButton = document.querySelector("#refresh-room");
    if (newButton) newButton.disabled = false;
  }
}

// Format the available aircraft readings for the tracking section of a shared room.
function positionSummary(position) {
  if (!position) return "";
  const altitude = position.altitudeHundredsOfFeet;
  const speed = position.groundspeedKnots;
  return `
    <div class="position-summary">
      <span>
        <strong>${escapeHtml(coordinatesText(position))}</strong>
        <small>Aircraft coordinates · observed ${escapeHtml(formatFlightTime(position.timestamp))}</small>
      </span>
      <span>${altitude == null ? "" : `<strong>${Math.round(altitude * 100).toLocaleString()} ft</strong><small>Reported altitude</small>`}</span>
      <span>${speed == null ? "" : `<strong>${escapeHtml(speed)} kt</strong><small>Reported ground speed</small>`}</span>
    </div>`;
}

// Label the source used for the flight details displayed in the room.
function dataSource(flight, receiver) {
  if (flight.demoFixture) return "Classroom example flight.";
  if (receiver || flight.scheduleUrl) return adsbCredit();
  return "Flight data from FlightAware AeroAPI.";
}
