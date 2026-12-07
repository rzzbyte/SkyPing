import express from "express";
import { readFileSync } from "node:fs";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { randomBytes, randomUUID } from "node:crypto";
import { getBearerCredential, createOwnerCredential, hashOwnerCredential, verifyOwnerCredential } from "./owner-auth.js";
import { FlightProviderError, TRAVELER_STATUSES, validateFlightSearch, validateLiveSearchDate } from "./flight-service.js";

const weatherStations = JSON.parse(readFileSync(new URL("./weather-stations.json", import.meta.url), "utf8"));

const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const PROVIDER_ID_PATTERN = /^[A-Za-z0-9._:-]{5,256}$/;
const TITLE_LIMIT = 80;
const NOTE_LIMIT = 280;

export function createApp({ database, provider, mode, cacheSeconds = 60 }) {
  const app = express();
  const publicLimiter = rateLimit({
    windowMs: 60_000,
    limit: 90,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many requests. Please wait a moment and try again." } }
  });
  const searchLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Flight searches are temporarily limited. Please try again shortly." } }
  });

  app.disable("x-powered-by");
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        upgradeInsecureRequests: null, // The classroom demo also runs over local HTTP.
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"]
      }
    }
  }));
  app.use(express.json({ limit: "16kb", strict: true }));

  app.get("/api/config", (request, response) => {
    response.json({ data: { mode, refreshSeconds: cacheSeconds } });
  });

  app.get("/api/weather/:station", publicLimiter, async (request, response) => {
    const code = request.params.station;
    if (!/^(?:[A-Z]{3}|[A-Z][A-Z0-9]{3})$/.test(code)) {
      return response.status(400).json({ error: { message: "Choose a valid airport station." } });
    }
    const station = code.length === 3 ? weatherStations[code] : code;
    if (!station) return response.json({ data: null });
    try {
      const upstream = await fetch(`https://aviationweather.gov/api/data/metar?ids=${station}&format=json`, {
        headers: { "User-Agent": "SkyPing-CIS355/1.0", Accept: "application/json" },
        signal: AbortSignal.timeout(6000)
      });
      if (!upstream.ok) throw new Error("Weather service unavailable");
      const rows = upstream.status === 204 ? [] : await upstream.json();
      const observation = rows.find(row => row.icaoId === station);
      response.set("Cache-Control", "public, max-age=300");
      return response.json({ data: observation ? {
        station, time: new Date(observation.obsTime * 1000).toISOString(),
        temperature: observation.temp, wind: observation.wspd
      } : null });
    } catch {
      return response.status(503).json({ error: { message: "Airport weather is unavailable. Try again later." } });
    }
  });

  app.get("/api/flights/nearby", publicLimiter, async (request, response, next) => {
    try {
      if (!provider.nearby) return response.status(404).json({ error: { message: "Nearby tracking requires ADS-B mode." } });
      response.json({ data: await provider.nearby() });
    } catch (error) { next(error); }
  });

  app.get("/api/flights", searchLimiter, async (request, response, next) => {
    const flightNumber = typeof request.query.flightNumber === "string"
      ? request.query.flightNumber.trim().toUpperCase()
      : "";
    const flightDate = typeof request.query.date === "string" ? request.query.date : "";
    const validationMessage = validateFlightSearch(flightNumber, flightDate);
    if (validationMessage) {
      return response.status(400).json({ error: { code: "INVALID_SEARCH", message: validationMessage } });
    }
    if (mode === "live") {
      const dateMessage = validateLiveSearchDate(flightDate);
      if (dateMessage) {
        return response.status(400).json({ error: { code: "DATE_OUT_OF_RANGE", message: dateMessage } });
      }
    }

    try {
      const flights = await provider.searchFlights(flightNumber, flightDate);
      return response.json({ data: { flights, mode } });
    } catch (error) {
      return next(error);
    }
  });

  app.post("/api/rooms", publicLimiter, async (request, response, next) => {
    const { flight, title, pickupNote, travelerStatus } = request.body || {};
    const inputError = validateRoomInput({ flight, title, pickupNote, travelerStatus }, { creating: true });
    if (inputError) {
      return response.status(400).json({ error: { code: "INVALID_ROOM", message: inputError } });
    }

    try {
      const snapshot = await provider.getFlight(flight.providerFlightId, flight);
      if (snapshot.providerFlightId !== flight.providerFlightId
        || snapshot.flightNumber.toUpperCase() !== flight.flightNumber.replace(/\s+/g, "").toUpperCase()) {
        return response.status(400).json({ error: { code: "FLIGHT_MISMATCH", message: "The selected flight could not be verified. Search again and choose a listed flight." } });
      }

      const ownerCredential = createOwnerCredential();
      const now = new Date().toISOString();
      const room = {
        id: randomUUID(),
        flightNumber: snapshot.flightNumber,
        flightDate: flight.flightDate,
        providerFlightId: snapshot.providerFlightId,
        flightSnapshot: snapshot,
        title: cleanText(title || `${snapshot.flightNumber} flight`),
        shareId: randomBytes(24).toString("base64url"),
        ownerTokenHash: await hashOwnerCredential(ownerCredential),
        pickupNote: cleanText(pickupNote || ""),
        travelerStatus: travelerStatus || "Traveling",
        createdAt: now,
        updatedAt: now
      };

      database.createRoom(room);
      database.saveTracking(room.providerFlightId, snapshot, now, new Date(Date.now() + cacheSeconds * 1000).toISOString());
      return response.status(201).json({
        data: { room: toPublicRoom(room), ownerCredential }
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/rooms/:shareId", publicLimiter, async (request, response, next) => {
    if (!isShareId(request.params.shareId)) {
      return response.status(404).json({ error: { code: "NOT_FOUND", message: "This flight room could not be found." } });
    }
    const room = database.getRoom(request.params.shareId);
    if (!room) {
      return response.status(404).json({ error: { code: "NOT_FOUND", message: "This flight room could not be found." } });
    }

    try {
      const tracking = await getTracking(room);
      return response.json({ data: { room: toPublicRoom(room), tracking } });
    } catch (error) {
      return next(error);
    }
  });

  app.post("/api/rooms/:shareId/refresh", publicLimiter, async (request, response, next) => {
    if (!isShareId(request.params.shareId)) {
      return response.status(404).json({ error: { code: "NOT_FOUND", message: "This flight room could not be found." } });
    }
    const room = database.getRoom(request.params.shareId);
    if (!room) {
      return response.status(404).json({ error: { code: "NOT_FOUND", message: "This flight room could not be found." } });
    }

    try {
      const tracking = await getTracking(room);
      return response.json({ data: { room: toPublicRoom(room), tracking } });
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/rooms/:shareId/owner", publicLimiter, async (request, response, next) => {
    const room = await findOwnedRoom(request, response, database);
    if (!room) return;
    try {
      return response.json({ data: { room: toPublicRoom(room) } });
    } catch (error) {
      return next(error);
    }
  });

  app.patch("/api/rooms/:shareId", publicLimiter, async (request, response, next) => {
    const room = await findOwnedRoom(request, response, database);
    if (!room) return;
    const inputError = validateRoomInput(request.body || {}, { creating: false });
    if (inputError) {
      return response.status(400).json({ error: { code: "INVALID_ROOM", message: inputError } });
    }
    const updated = database.updateRoom(request.params.shareId, {
      title: cleanText(request.body.title),
      pickupNote: cleanText(request.body.pickupNote),
      travelerStatus: request.body.travelerStatus
    }, new Date().toISOString());
    return response.json({ data: { room: toPublicRoom(updated) } });
  });

  app.delete("/api/rooms/:shareId", publicLimiter, async (request, response, next) => {
    const room = await findOwnedRoom(request, response, database);
    if (!room) return;
    database.deleteRoom(room.share_id);
    return response.status(204).end();
  });

  app.use("/api", (request, response) => {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "API route not found." } });
  });

  app.use("/map-assets", express.static("node_modules/leaflet/dist"));
  app.use(express.static("public", { index: false, maxAge: mode === "live" ? "1h" : 0 }));
  app.use((request, response, next) => {
    if (request.method !== "GET" || request.path.startsWith("/api/")) return next();
    return response.sendFile("index.html", { root: "public" });
  });

  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof FlightProviderError) {
      return response.status(error.status).json({
        error: {
          code: error.status === 429 ? "PROVIDER_RATE_LIMITED" : "FLIGHT_DATA_UNAVAILABLE",
          message: error.message
        }
      });
    }
    if (error?.type === "entity.parse.failed") {
      return response.status(400).json({ error: { code: "INVALID_JSON", message: "The request body must be valid JSON." } });
    }
    console.error("SkyPing request failed:", error?.name || "Error");
    return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "SkyPing could not complete that request. Please try again." } });
  });

  async function getTracking(room) {
    const cached = database.getCachedTracking(room.provider_flight_id);
    const now = Date.now();
    const snapshot = { ...parseFlightSnapshot(room.flight_snapshot), flightDate: room.flight_date };
    const source = snapshot.demoFixture ? "demo" : /^(adsb|schedule):/.test(room.provider_flight_id) ? "adsb" : "live";
    if (source !== mode) return { data: cached?.payload || snapshot, fetchedAt: cached?.fetchedAt || room.created_at,
      stale: true, warning: "This room uses a different flight source. Showing its saved report." };
    if (cached && Date.parse(cached.expiresAt) > now) {
      return { data: cached.payload, fetchedAt: cached.fetchedAt, stale: false };
    }
    try {
      const data = await provider.getFlight(room.provider_flight_id, snapshot);
      const fetchedAt = new Date().toISOString();
      const expiresAt = new Date(Date.now() + cacheSeconds * 1000).toISOString();
      database.saveTracking(room.provider_flight_id, data, fetchedAt, expiresAt);
      return { data, fetchedAt, stale: false };
    } catch (error) {
      if (!(error instanceof FlightProviderError) && !cached) throw error;
      return {
        data: cached?.payload || snapshot,
        fetchedAt: cached?.fetchedAt || room.created_at,
        stale: true,
        warning: "The latest refresh failed. Showing the last successfully received flight data."
      };
    }
  }

  return app;
}

async function findOwnedRoom(request, response, database) {
  if (!isShareId(request.params.shareId)) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "This flight room could not be found." } });
    return null;
  }
  const room = database.getRoom(request.params.shareId);
  if (!room) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "This flight room could not be found." } });
    return null;
  }
  const credential = getBearerCredential(request);
  if (!credential) {
    response.status(401).json({ error: { code: "OWNER_AUTH_REQUIRED", message: "Owner access is required for this action." } });
    return null;
  }

  try {
    const valid = await verifyOwnerCredential(credential, room.owner_token_hash);
    if (!valid) {
      response.status(401).json({ error: { code: "OWNER_AUTH_REQUIRED", message: "Owner access is required for this action." } });
      return null;
    }
    return room;
  } catch {
    response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "SkyPing could not verify owner access." } });
    return null;
  }
}

function isShareId(value) {
  return SHARE_ID_PATTERN.test(value);
}

function validateRoomInput(input, { creating }) {
  if (creating) {
    const flight = input.flight;
    const validationMessage = validateFlightSearch(flight?.flightNumber, flight?.flightDate);
    if (validationMessage) return validationMessage;
    if (typeof flight.providerFlightId !== "string" || !PROVIDER_ID_PATTERN.test(flight.providerFlightId)) {
      return "Select a flight from the search results before creating a room.";
    }
  } else if (typeof input.title !== "string" || !input.title.trim()) {
    return "Add a title for this flight room.";
  }

  const title = creating ? (input.title || `${input.flight.flightNumber} flight`) : input.title;
  const pickupNote = input.pickupNote ?? "";
  const status = input.travelerStatus ?? "Traveling";
  if (typeof title !== "string" || !title.trim() || title.trim().length > TITLE_LIMIT) {
    return `Room titles must be between 1 and ${TITLE_LIMIT} characters.`;
  }
  if (typeof pickupNote !== "string" || pickupNote.length > NOTE_LIMIT) {
    return `Pickup notes must be ${NOTE_LIMIT} characters or fewer.`;
  }
  if (!TRAVELER_STATUSES.includes(status)) {
    return "Choose a valid traveler status.";
  }
  if (creating && (typeof input.flight !== "object" || input.flight === null)) {
    return "Choose a flight from the search results.";
  }
  return null;
}

function cleanText(value) {
  return value.trim();
}

function parseFlightSnapshot(value) {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function toPublicRoom(room) {
  const flight = parseFlightSnapshot(room.flight_snapshot || room.flightSnapshot);
  return {
    id: room.id,
    shareId: room.share_id || room.shareId,
    title: room.title,
    flightNumber: room.flight_number || room.flightNumber,
    flightDate: room.flight_date || room.flightDate,
    providerFlightId: room.provider_flight_id || room.providerFlightId,
    pickupNote: room.pickup_note ?? room.pickupNote,
    travelerStatus: room.traveler_status || room.travelerStatus,
    createdAt: room.created_at || room.createdAt,
    updatedAt: room.updated_at || room.updatedAt,
    flight
  };
}
