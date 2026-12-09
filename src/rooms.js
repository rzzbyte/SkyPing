import { Router } from "express";
import { randomBytes, randomUUID } from "node:crypto";
import { createOwnerCredential, hashOwnerCredential, requireOwner } from "./owner-auth.js";
import { FlightProviderError, TRAVELER_STATUSES, validateFlightSearch } from "./flight-service.js";

// Every route here starts with /api/rooms.
export function roomRoutes({ database, provider, mode, cacheSeconds }) {
  const router = Router();

  // Create a room and return its owner key to the creating browser.
  router.post("/", async (request, response) => {
    const input = request.body || {};
    const flight = input.flight;
    const searchError = validateFlightSearch(flight?.flightNumber, flight?.flightDate);
    if (searchError) return invalidRoom(response, searchError);
    if (typeof flight.providerFlightId !== "string" || !/^[A-Za-z0-9._:-]{5,256}$/.test(flight.providerFlightId)) {
      return invalidRoom(response, "Select a flight from the search results before creating a room.");
    }
    const title = input.title || `${flight.flightNumber} flight`;
    const pickupNote = input.pickupNote ?? "";
    const travelerStatus = input.travelerStatus ?? "Traveling";
    const inputError = validateRoomFields(title, pickupNote, travelerStatus);
    if (inputError) return invalidRoom(response, inputError);

    // Use the provider's copy of the chosen flight before saving it.
    const snapshot = await provider.getFlight(flight.providerFlightId, flight);
    const selectedNumber = flight.flightNumber.replace(/\s+/g, "").toUpperCase();
    if (snapshot.providerFlightId !== flight.providerFlightId || snapshot.flightNumber.toUpperCase() !== selectedNumber) {
      return response.status(400).json({ error: { code: "FLIGHT_MISMATCH", message: "The selected flight could not be verified. Search again and choose a listed flight." } });
    }

    const ownerCredential = createOwnerCredential();
    const now = new Date().toISOString();
    const room = {
      id: randomUUID(),
      shareId: randomBytes(24).toString("base64url"),
      ownerTokenHash: await hashOwnerCredential(ownerCredential),
      flightNumber: snapshot.flightNumber,
      flightDate: flight.flightDate,
      providerFlightId: snapshot.providerFlightId,
      flight: snapshot,
      title: input.title ? title.trim() : `${snapshot.flightNumber} flight`,
      pickupNote: pickupNote.trim(),
      travelerStatus,
      createdAt: now,
      updatedAt: now
    };
    database.createRoom(room);
    rememberTracking(room, snapshot, now);
    response.status(201).json({ data: { room: publicRoom(room), ownerCredential } });
  });

  // Load the room once for any route below that has a share ID.
  router.param("shareId", (request, response, next, shareId) => {
    const validId = /^[A-Za-z0-9_-]{32,64}$/.test(shareId);
    const room = validId ? database.getRoom(shareId) : null;
    if (!room) {
      return response.status(404).json({ error: { code: "NOT_FOUND", message: "This flight room could not be found." } });
    }
    request.room = room;
    next();
  });

  // Shared link: anyone with the link can read the room or refresh its flight data.
  async function showRoom(request, response) {
    const tracking = await getTracking(request.room);
    response.json({ data: { room: publicRoom(request.room), tracking } });
  }
  router.get("/:shareId", showRoom);
  router.post("/:shareId/refresh", showRoom);

  // Owner routes: Express checks the key before loading the editor, saving edits or deleting.
  router.get("/:shareId/owner", requireOwner, (request, response) => {
    response.json({ data: { room: publicRoom(request.room) } });
  });

  router.patch("/:shareId", requireOwner, (request, response) => {
    const { title, pickupNote = request.room.pickupNote, travelerStatus = request.room.travelerStatus } = request.body || {};
    if (typeof title !== "string" || !title.trim()) return invalidRoom(response, "Add a title for this flight room.");
    const error = validateRoomFields(title, pickupNote, travelerStatus);
    if (error) return invalidRoom(response, error);

    const changes = { title: title.trim(), pickupNote: pickupNote.trim(), travelerStatus };
    const updated = database.updateRoom(request.room.shareId, changes, new Date().toISOString());
    response.json({ data: { room: publicRoom(updated) } });
  });

  router.delete("/:shareId", requireOwner, (request, response) => {
    database.deleteRoom(request.room.shareId);
    response.status(204).end();
  });

  // Save the flight report and the time when the room should check for a newer one.
  function rememberTracking(room, flight, fetchedAt) {
    const expiresAt = new Date(Date.parse(fetchedAt) + cacheSeconds * 1000).toISOString();
    database.saveTracking(room.providerFlightId, flight, fetchedAt, expiresAt);
  }

  // Use the saved flight report while it is fresh, then ask the provider for an update.
  async function getTracking(room) {
    const cached = database.getCachedTracking(room.providerFlightId);
    const snapshot = { ...room.flight, flightDate: room.flightDate };
    const lastReport = {
      data: cached?.payload || snapshot,
      fetchedAt: cached?.fetchedAt || room.createdAt
    };
    if (flightSource(room) !== mode) {
      return { ...lastReport, stale: true, warning: "This room uses a different flight source. Showing its saved report." };
    }
    if (cached && Date.parse(cached.expiresAt) > Date.now()) {
      return { ...lastReport, stale: false };
    }
    try {
      const data = await provider.getFlight(room.providerFlightId, snapshot);
      const fetchedAt = new Date().toISOString();
      rememberTracking(room, data, fetchedAt);
      return { data, fetchedAt, stale: false };
    } catch (error) {
      if (!(error instanceof FlightProviderError) && !cached) throw error;
      return { ...lastReport, stale: true, warning: "The latest refresh failed. Showing the last successfully received flight data." };
    }
  }

  return router;
}

// Identify which provider created the room so its ID goes back to the correct source.
function flightSource(room) {
  if (room.flight.demoFixture) return "demo";
  if (/^(adsb|schedule):/.test(room.providerFlightId)) return "adsb";
  return "live";
}

// Remove the private owner-key hash before sending the room to a browser.
function publicRoom(room) {
  const { ownerTokenHash, ...visible } = room;
  return visible;
}

// Return an HTTP 400 response with the reason the submitted room could not be saved.
function invalidRoom(response, message) {
  return response.status(400).json({ error: { code: "INVALID_ROOM", message } });
}

// Check the title, pickup note and allowed traveler statuses before writing to SQLite.
function validateRoomFields(title, note, status) {
  if (typeof title !== "string" || !title.trim() || title.trim().length > 80) return "Room titles must be between 1 and 80 characters.";
  if (typeof note !== "string" || note.length > 280) return "Pickup notes must be 280 characters or fewer.";
  if (!TRAVELER_STATUSES.includes(status)) return "Choose a valid traveler status.";
  return null;
}
