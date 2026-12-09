// Express serves the pages and handles flight searches, airport weather and room requests.
import express from "express";
import { createWeatherLookup } from "./weather.js";
import { readFileSync } from "node:fs";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { roomRoutes } from "./rooms.js";
import { FlightProviderError, validateFlightSearch, validateLiveSearchDate } from "./flight-service.js";

const weatherStations = JSON.parse(readFileSync(new URL("./weather-stations.json", import.meta.url), "utf8"));

export function createApp({ database, provider, mode, cacheSeconds = 60 }) {
  const app = express();
  const lookupWeather = createWeatherLookup();
  const publicLimiter = limitRequests(90, "Too many requests. Please wait a moment and try again.");
  const searchLimiter = limitRequests(20, "Flight searches are temporarily limited. Please try again shortly.");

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
      const report = await lookupWeather(station);
      response.set("Cache-Control", report.stale || !report.data ? "no-store" : "public, max-age=60");
      return response.json(report);
    } catch {
      return response.status(503).json({ error: { message: "Airport weather is unavailable. Try again later." } });
    }
  });

  app.get("/api/flights/nearby", publicLimiter, async (request, response) => {
    if (!provider.nearby) return response.status(404).json({ error: { message: "Nearby tracking requires ADS-B mode." } });
    response.json(await provider.nearby());
  });

  app.get("/api/flights", searchLimiter, async (request, response) => {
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

    const flights = await provider.searchFlights(flightNumber, flightDate);
    response.json({ data: { flights, mode } });
  });

  app.use("/api/rooms", publicLimiter, roomRoutes({ database, provider, mode, cacheSeconds }));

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

  return app;
}

function limitRequests(limit, message) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message } }
  });
}
