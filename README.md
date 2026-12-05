# SkyPing

SkyPing is a small full-stack flight tracker for travelers and the people meeting them. Search for a flight, create a room, add a pickup note, and share a view-only link. No account is required.

## Run locally

Requirements: Node.js 20 or newer and npm.

From the SkyPing folder, on macOS, Linux or Windows:

```sh
npm ci
npm start
```

Open http://localhost:3000. The default flight examples need no API key. The app creates the local SQLite database on startup. For optional configuration, copy .env.example to .env and restart the server. Use one server process per database file.

The local database is saved at `data/skyping.sqlite`. To use another location, set `DATABASE_PATH` in `.env`.

## Demo and live data

`FLIGHT_DATA_MODE=demo` is the default in `.env.example`. The deterministic fixtures demonstrate scheduled, airborne, landed, canceled, and no-position flights. Demo indicators are visible in the interface; these fixtures are examples and are never described as live locations.

For FlightAware data, set these values in the server-side `.env` file:

```dotenv
FLIGHT_DATA_MODE=live
AEROAPI_KEY=your_flightaware_aeroapi_key
```

Restart the server after changing the file. The key is sent only from the backend to FlightAware in the documented `x-apikey` header. It is not included in frontend code or API responses. Live flight search is limited to the supported AeroAPI date window; searches outside it receive a clear validation message. Provider failures, invalid credentials, and rate limits never switch to demo data. When a refresh fails after a successful response, SkyPing continues to show that response with a stale-data warning.

The live adapter uses FlightAware's documented [`GET /flights/{ident}` endpoint](https://static.flightaware.com/rsrc/aeroapi/aeroapi-openapi.yml), with `ident_type`, `start`, and `end` for flight-number/date search. It uses `fa_flight_id` for a selected flight and reads `last_position`, scheduled/estimated/actual event times, and airport time zones when returned.

## Pages

- **Home** explains the shared-flight flow and links to search and saved rooms.
- **Explore flights** searches by flight number/date, distinguishes flight instances, and lets the traveler choose one.
- **My flight rooms** loads only rooms whose owner references are stored in the current browser. It supports opening, editing, sharing, and confirmed deletion.
- **Flight room** works at a direct share URL and after a browser refresh. Viewers can see the available flight/status data, an optional map, local and destination arrival times, pickup note, and traveler status.
- **Add/edit room** keeps the selected provider flight identity separate from editable title, note, and traveler status.

Leaflet displays reported coordinates on OpenStreetMap tiles when both are available. The map includes attribution. If coordinates or map assets are unavailable, the page still shows the flight information and explains the missing map or position.

## Ownership and sharing

Creating a room generates a random owner credential. The server stores only a salted scrypt hash. The credential is returned once to the creating browser and saved in that browser's local storage; protected requests send it in an `Authorization: Bearer ...` header.

The share ID grants view-only access. Public endpoints cannot edit or delete a room, and there is no public room-list endpoint. **Management access is browser-specific**: clearing browser storage, switching browsers, or losing that browser can permanently remove the owner's access. SkyPing does not provide accounts or credential recovery.

## API

JSON endpoints return `{ "data": ... }` on success and `{ "error": { "code": ..., "message": ... } }` for errors.

| Method | Route | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/config` | Public | Current data mode and refresh interval |
| `GET` | `/api/flights?flightNumber=AAL100&date=YYYY-MM-DD` | Rate limited | Search flight instances |
| `POST` | `/api/rooms` | Rate limited | Verify a selected flight and create a room; returns its owner credential once |
| `GET` | `/api/rooms/:shareId` | Public, rate limited | Read room and latest available tracking data |
| `POST` | `/api/rooms/:shareId/refresh` | Public, rate limited | Refresh tracking data, subject to the server cache |
| `GET` | `/api/rooms/:shareId/owner` | Owner header required | Read a room for the browser's room list/editor |
| `PATCH` | `/api/rooms/:shareId` | Owner header required | Update title, pickup note, or traveler status |
| `DELETE` | `/api/rooms/:shareId` | Owner header required | Delete a room |

Flight search is limited to 20 requests per minute per client, and other public API endpoints to 90 requests per minute. Tracking responses are cached for 60 seconds by default; `FLIGHT_CACHE_SECONDS` accepts values from 30 to 300. Only the exact room ID and owner credential held by the browser are used to fetch that browser's rooms.

## Project layout

```text
server.js                 Express startup
src/app.js                HTTP routes, validation, and access checks
src/flight-service.js     Demo and FlightAware adapters, normalization
src/database.js           SQLite initialization and migration runner
migrations/               Versioned SQL schema
public/                   Static HTML, CSS, and vanilla JavaScript
tests/                    Node.js API, provider, and time-format tests
```

Useful commands:

```powershell
npm run dev
npm start
npm run migrate
npm test
```

## Known limitations

- There are no user accounts or cross-browser owner recovery.
- A share link is unlisted rather than password protected. Anyone with the link can view the room.
- Flight positions and estimates are limited to what FlightAware currently reports for the configured account; missing information remains unavailable.
- Live AeroAPI credentials and a FlightAware account are required for live data. Demo mode is the no-cost local experience.
- OpenStreetMap tiles require a network connection. Leaflet is served locally.

## Classroom walkthrough

Use Node 20+ and one terminal in this folder. Run `npm ci`, then `npm start`.
Open http://localhost:3000. The default demo works without an environment file.

1. On **Explore flights**, search AAL100 for today's date. Choose **Current weather at LAX** to see a timestamped NOAA airport observation. The weather is current even when the selected flight is a labeled example. This lookup requires internet access and no key. [NOAA Aviation Weather Center API](https://aviationweather.gov/data/api/)
2. Pick the airborne JFK–LAX example. Create a room called **Friday pickup** and enter **Arrivals, door 4**. Compare the arrival time in your zone with the destination time.
3. Choose **Copy share link**. Open it in a private browser window on the same laptop to show the guest view. A localhost link works on that laptop only. For a second phone, open the app using the laptop’s reachable LAN address first and copy the link from that origin.
4. In the original browser, edit the status to **Ready for pickup**. Refresh the guest view. In **My flight rooms**, delete the room and refresh the guest link again.
5. To demonstrate a fallback, create the canceled example. Its details explain the missing position. The room and pickup plan also work when map tiles or weather cannot load.

Run `npm test` for the API, permissions, time-zone and flight-data checks. The five pages are Home, Explore, My flight rooms, Flight room and Add/Edit room. The backend stores rooms and cached tracking reports in SQLite. Map code is included by npm; only the map tiles need a network connection.

The presentation/SkyPing-Slides.pptx file includes the classroom walkthrough and presenter notes.
