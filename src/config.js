// Read the server settings at startup. By default SkyPing uses public flight data.
import "dotenv/config";
import path from "node:path";

const cacheSeconds = Number(process.env.FLIGHT_CACHE_SECONDS || 60);

export const config = {
  port: Number(process.env.PORT || 3000),
  mode: (process.env.FLIGHT_DATA_MODE || "adsb").toLowerCase(),
  aeroApiKey: process.env.AEROAPI_KEY || "",
  databasePath: path.resolve(process.env.DATABASE_PATH || "data/skyping.sqlite"),
  cacheSeconds
};

// Check the settings before opening a database or accepting requests.
if (!["adsb", "demo", "live"].includes(config.mode)) {
  throw new Error("FLIGHT_DATA_MODE must be adsb, demo, or live.");
}

if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

if (!Number.isInteger(config.cacheSeconds) || config.cacheSeconds < 30 || config.cacheSeconds > 300) {
  throw new Error("FLIGHT_CACHE_SECONDS must be an integer between 30 and 300.");
}
