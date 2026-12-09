// Start one Express server with the configured flight source and SQLite file.
import { config } from "./src/config.js";
import { openDatabase } from "./src/database.js";
import { createFlightProvider } from "./src/flight-service.js";
import { createApp } from "./src/app.js";

const database = await openDatabase(config.databasePath);
const provider = createFlightProvider({
  mode: config.mode,
  apiKey: config.aeroApiKey,
  cacheSeconds: config.cacheSeconds
});
const app = createApp({
  database,
  provider,
  mode: config.mode,
  cacheSeconds: config.cacheSeconds
});

const server = app.listen(config.port, () => {
  console.log(`SkyPing is running at http://localhost:${config.port} (${config.mode.toUpperCase()} flight data)`);
});

// When the server is stopped, finish open requests and flush the SQLite database to disk.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => {
      database.close();
      process.exit(0);
    });
  });
}
