// Add/Edit page. One HTML form creates a room or updates the selected room.
import { api, app, escapeHtml, modeNote, showTemplate } from "./page.js";
import { canStoreOwnerReferences, getOwnerReference, loadOwnedRoom, ownerHeaders, saveOwnerReference } from "./room-access.js";
import { positionText, statusClass } from "./flight-details.js";
import { formatDateOnly } from "./time.js";

// Prepare the form from the selected flight for creation or the owner’s saved room for editing.
export async function renderRoomForm(mode, shareId) {
  const owner = shareId ? getOwnerReference(shareId) : null;
  let room = null;
  let selectedFlight = null;
  if (shareId) {
    if (!owner) {
      app.innerHTML = `
        <div class="empty-state">
          <h1>Owner access not found</h1>
          <p>This browser does not have the credential for this room. Ask the room creator to manage it from their browser.</p>
          <a class="button button-outline" href="/room/${encodeURIComponent(shareId)}">View the shared room</a>
        </div>`;
      return;
    }
    try {
      room = await loadOwnedRoom(owner);
    } catch (error) {
      app.innerHTML = `
        <div class="notice notice-error" role="alert">
          <h1>Could not open the editor</h1>
          <p>${escapeHtml(error.message)}</p>
          <a class="button button-outline" href="/room/${encodeURIComponent(shareId)}">View the shared room</a>
        </div>`;
      return;
    }
  } else {
    try {
      selectedFlight = JSON.parse(sessionStorage.getItem("skyping.selected-flight") || "null");
    } catch {
      selectedFlight = null;
    }
    if (!selectedFlight) {
      app.innerHTML = `
        <div class="empty-state">
          <h1>Choose a flight first</h1>
          <p>Search for a flight and choose an exact departure before creating a room.</p>
          <a class="button button-primary" href="/explore">Explore flights</a>
        </div>`;
      return;
    }
  }

  const flight = room?.flight || selectedFlight;
  showTemplate("room-form-page");
  const form = document.querySelector("#room-form");
  form.elements.title.value = room?.title || flight.flightNumber + " flight";
  if (room) {
    app.querySelector("h1").textContent = "Edit flight room";
    app.querySelector("#form-eyebrow").textContent = "Room settings";
    app.querySelector("#form-intro").textContent = "Update the room details your guests see.";
    app.querySelector("#cancel-form").href = "/room/" + encodeURIComponent(shareId);
    form.querySelector("[type=submit]").textContent = "Save changes";
    form.elements.pickupNote.value = room.pickupNote || "";
    form.elements.travelerStatus.value = room.travelerStatus || "Traveling";
  }
  app.querySelector(".flight-summary-card").innerHTML = flightSummary(flight, room?.flightDate || flight.flightDate);
  app.insertAdjacentHTML("beforeend", modeNote(mode));
  form.addEventListener("submit", event => saveRoom(event, flight, owner));
}

// Show which flight and date the pickup plan belongs to before the form is submitted.
function flightSummary(flight, date) {
  let route;
  if (flight.providerFlightId.startsWith("adsb:")) {
    route = `<p>${escapeHtml(positionText(flight))}</p>`;
  } else {
    const origin = flight.origin || {};
    const destination = flight.destination || {};
    route = `
      <div class="summary-route">
        <span>${escapeHtml(origin.code || "—")}</span>
        <span aria-hidden="true">→</span>
        <span>${escapeHtml(destination.code || "—")}</span>
      </div>
      <p>${escapeHtml(origin.city || origin.name || "Origin unavailable")} to ${escapeHtml(destination.city || destination.name || "Destination unavailable")}</p>`;
  }
  return `
    <p class="eyebrow">Selected flight</p>
    <h2>${escapeHtml(flight.flightNumber)}</h2>
    ${route}
    <p><strong>Date</strong><br>${escapeHtml(formatDateOnly(date))}</p>
    <p><strong>Airline status</strong><br>
      <span class="status-pill ${statusClass(flight.airlineStatus)}">${escapeHtml(flight.airlineStatus)}</span>
    </p>
    <p class="small-copy">Flight identity is fixed for this room. Only its title, note, and traveler status can be edited.</p>`;
}

// Send a new plan with POST or an owner’s edit with PATCH and handle the server’s response.
async function saveRoom(event, flight, owner) {
  event.preventDefault();
  const form = event.currentTarget;
  const message = document.querySelector("#form-message");
  if (!form.reportValidity()) return;
  if (!owner && !canStoreOwnerReferences()) {
    message.innerHTML = `<p class="notice notice-error" role="alert">Browser storage is unavailable. Enable storage before creating a room so you can keep owner access.</p>`;
    return;
  }
  const values = Object.fromEntries(new FormData(form));
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  message.innerHTML = `<p class="inline-loading"><span class="spinner" aria-hidden="true"></span>${owner ? "Saving changes…" : "Creating your room…"}</p>`;
  try {
    if (owner) {
      const result = await api(`/api/rooms/${encodeURIComponent(owner.shareId)}`, {
        method: "PATCH",
        headers: ownerHeaders(owner),
        body: JSON.stringify(values)
      });
      window.location.assign(`/room/${encodeURIComponent(result.data.room.shareId)}#updated`);
    } else {
      const result = await api("/api/rooms", {
        method: "POST",
        body: JSON.stringify({ flight, ...values })
      });
      saveOwnerReference(result.data.room.shareId, result.data.ownerCredential);
      sessionStorage.removeItem("skyping.selected-flight");
      window.location.assign(`/room/${encodeURIComponent(result.data.room.shareId)}#created`);
    }
  } catch (error) {
    message.innerHTML = `<p class="notice notice-error" role="alert">${escapeHtml(error.message)}</p>`;
    submit.disabled = false;
  }
}
