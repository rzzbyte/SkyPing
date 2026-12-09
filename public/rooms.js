// My flight rooms. Load the saved rooms this browser owns and show their management buttons.
import { api, app, escapeHtml, modeNote, showSuccess } from "./page.js";
import { getOwnerReference, loadOwnedRoom, ownerHeaders, readOwnerReferences, removeOwnerReference, shareRoom } from "./room-access.js";
import { statusClass } from "./flight-details.js";
import { formatDateOnly } from "./time.js";

// Read this browser’s saved room references and load the current pickup plans from the server.
export async function renderRooms(mode) {
  app.innerHTML = `
    <section class="page-heading page-heading-row">
      <div>
        <p class="eyebrow">Your saved trips</p>
        <h1>My flight rooms</h1>
        <p>Room management is tied to this browser. Keep a copy of each share link somewhere safe.</p>
      </div>
      <a class="button button-primary" href="/explore">Create a room <span aria-hidden="true">→</span></a>
    </section>
    ${modeNote(mode)}
    <div id="rooms-list" class="room-list" aria-live="polite"><p class="inline-loading"><span class="spinner" aria-hidden="true"></span>Loading your rooms…</p></div>
  `;
  const container = document.querySelector("#rooms-list");
  const owners = readOwnerReferences();
  if (!owners.length) {
    container.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon" aria-hidden="true">✈</span>
        <h2>Your flight rooms will appear here</h2>
        <p>Create a room after choosing a flight. Its owner key stays in this browser, so management access can be lost if browser storage is cleared.</p>
        <a class="button button-primary" href="/explore">Explore flights</a>
      </div>`;
    return;
  }
  const entries = await Promise.all(owners.map(loadRoomEntry));
  const cards = entries.filter(entry => entry.room).map(entry => roomListCard(entry.room));
  const warnings = entries.filter(entry => !entry.room).map(entry => missingRoom(entry.shareId));
  container.innerHTML = cards.concat(warnings).join("");
  container.querySelectorAll("[data-delete-room]").forEach((button) => {
    button.addEventListener("click", () => deleteRoom(button.dataset.deleteRoom, mode));
  });
  container.querySelectorAll("[data-share-room]").forEach((button) => {
    button.addEventListener("click", () => shareRoom(button.dataset.shareRoom, button));
  });
  container.querySelectorAll("[data-forget]").forEach((button) => {
    button.addEventListener("click", () => {
      removeOwnerReference(button.dataset.forget);
      renderRooms(mode);
    });
  });
}

// A deleted or unreachable room should not hide the other saved rooms.
async function loadRoomEntry(owner) {
  try {
    return { room: await loadOwnedRoom(owner) };
  } catch {
    return { shareId: owner.shareId };
  }
}

// Show a saved reference that could not be loaded and let the user forget it.
function missingRoom(shareId) {
  return `
    <div class="notice notice-warning">
      <strong>A saved room could not be opened.</strong>
      <p>Its owner credential may have been cleared or the room may have been deleted.
        <button class="text-button" type="button" data-forget="${escapeHtml(shareId)}">Remove this local reference</button>
      </p>
    </div>`;
}

// Build one saved-room entry with links and actions for its owner.
function roomListCard(room) {
  const shareId = encodeURIComponent(room.shareId);
  let route = "ADS-B observation";
  if (!room.providerFlightId.startsWith("adsb:")) {
    route = `<span>${escapeHtml(room.flight.origin?.code || "—")}</span>
      <i aria-hidden="true">→</i>
      <span>${escapeHtml(room.flight.destination?.code || "—")}</span>`;
  }
  return `
    <article class="room-list-card">
      <div class="room-list-copy">
        <p class="eyebrow">${escapeHtml(room.flightNumber)} · ${escapeHtml(formatDateOnly(room.flightDate))}</p>
        <h2><a href="/room/${shareId}">${escapeHtml(room.title)}</a></h2>
        <div class="room-route">
          ${route}
          <span class="status-pill ${statusClass(room.flight.airlineStatus)}">${escapeHtml(room.flight.airlineStatus)}</span>
        </div>
        <p class="small-copy">Pickup: ${escapeHtml(room.travelerStatus)}</p>
      </div>
      <div class="room-list-actions">
        <a class="button button-outline button-small" href="/room/${shareId}">Open room</a>
        <a class="button button-quiet button-small" href="/rooms/${shareId}/edit">Edit</a>
        <button class="button button-quiet button-small" type="button" data-share-room="${escapeHtml(room.shareId)}">Share</button>
        <button class="button button-danger-quiet button-small" type="button" data-delete-room="${escapeHtml(room.shareId)}">Delete</button>
      </div>
    </article>
  `;
}

// Confirm the deletion, send the owner key and remove the saved reference after the server succeeds.
async function deleteRoom(shareId, mode) {
  if (!window.confirm("Delete this flight room? Anyone with its link will no longer be able to view it.")) return;
  const owner = getOwnerReference(shareId);
  if (!owner) return;
  try {
    await api(`/api/rooms/${encodeURIComponent(shareId)}`, {
      method: "DELETE",
      headers: ownerHeaders(owner)
    });
    removeOwnerReference(shareId);
    await renderRooms(mode);
    showSuccess("Flight room deleted.");
  } catch (error) {
    window.alert(`The room could not be deleted: ${error.message}`);
  }
}
