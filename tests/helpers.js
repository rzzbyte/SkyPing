import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";
import { createFlightProvider } from "../src/flight-service.js";

export async function startTestApp(t, { provider, mode = "demo" } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "skyping-test-"));
  const database = await openDatabase(path.join(directory, "test.sqlite"));
  const flightProvider = provider || createFlightProvider({ mode });
  const app = createApp({ database, provider: flightProvider, mode, cacheSeconds: 30 });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();

  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  return { baseUrl: `http://127.0.0.1:${address.port}`, database };
}

export async function requestJson(baseUrl, route, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, options);
  const body = response.status === 204 ? null : await response.json();
  return { response, body };
}

export function jsonBody(value) {
  return { headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) };
}
