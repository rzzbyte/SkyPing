# SkyPing

**Project authors:** Pratham Patel and Riwaz Shreshta

SkyPing is a small full-stack flight tracker for travelers and the people meeting them. Search for a flight, create a room, add a pickup note, and share a view-only link. No account is required.

## Run locally

Requirements: Node.js 20 or newer and npm.

From the SkyPing folder, on macOS, Linux or Windows:

```sh
npm ci
npm start
```

Open http://localhost:3000. Live aircraft tracking works immediately with an internet connection and no API key. The app creates the local SQLite database on startup. For optional configuration, copy .env.example to .env and restart the server. Use one server process per database file.

The local database is saved at `data/skyping.sqlite`. To use another location, set `DATABASE_PATH` in `.env`.

## Flight data

The default is `FLIGHT_DATA_MODE=adsb`. Enter an airline flight number and the local departure date to find a scheduled flight before boarding. SkyPing reads the public FlightStats tracker page for that date, including route, times, status and any published terminal or gate. A shared room pins the specific flight record. FlightStats page availability and markup can change. [FlightStats tracker](https://www.flightstats.com/v2/flight-tracker/search)

Explore suggests JFK flights from the receiver feed or the FlightStats departure board, labeling the source. It can reuse the last successful list for up to 30 minutes during an outage. Aircraft positions come from ADS-B.lol. For a scheduled flight, the map uses a recent observation matching the active leg’s callsign and aircraft registration. A scheduled room works without coordinates. When only a receiver observation is available, SkyPing shows its timestamp and telemetry. Destination weather comes from NOAA. SkyPing retries transient failures once and can show a labeled last report from the same station when its observation is under three hours old. For schedules with a three-letter arrival airport code, SkyPing looks up the ICAO station using the OurAirports directory. [ADS-B.lol API](https://api.adsb.lol/docs) · [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/) · [NOAA weather API](https://aviationweather.gov/data/api/)

Set `FLIGHT_DATA_MODE=demo` to explore scheduled, airborne, landed, canceled, and missing-position examples offline. The interface labels each fixture. Live weather requires internet access.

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

Leaflet draws the route and reported coordinates over bundled [Natural Earth geography](https://www.naturalearthdata.com/about/terms-of-use/). The public-domain map includes coastlines, lakes, country borders, and regional boundaries from the 1:50m dataset. If coordinates or map assets are unavailable, the page still shows the flight information and explains the missing map or position.

## Ownership and sharing

Creating a room generates a random owner credential. The server stores only a salted scrypt hash. The credential is returned once to the creating browser and saved in that browser's local storage; protected requests send it in an `Authorization: Bearer ...` header.

The share ID grants view-only access. Public endpoints cannot edit or delete a room, and there is no public room-list endpoint. **Management access is browser-specific**: clearing browser storage, switching browsers, or losing that browser can permanently remove the owner's access. SkyPing does not provide accounts or credential recovery.

## API

JSON endpoints return `{ "data": ... }` on success and `{ "error": { "code": ..., "message": ... } }` for errors.

| Method | Route | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/config` | Public | Current data mode and refresh interval |
| `GET` | `/api/flights?flightNumber=AAL100&date=YYYY-MM-DD` | Rate limited | Search flight instances |
| `GET` | `/api/flights/nearby` | Rate limited | JFK receiver sightings or dated departures, labeled by source |
| `GET` | `/api/weather/:station` | Rate limited | Latest NOAA airport observation |
| `POST` | `/api/rooms` | Rate limited | Verify a selected flight and create a room; returns its owner credential once |
| `GET` | `/api/rooms/:shareId` | Public, rate limited | Read room and latest available tracking data |
| `POST` | `/api/rooms/:shareId/refresh` | Public, rate limited | Refresh tracking data, subject to the server cache |
| `GET` | `/api/rooms/:shareId/owner` | Owner header required | Read a room for the browser's room list/editor |
| `PATCH` | `/api/rooms/:shareId` | Owner header required | Update title, pickup note, or traveler status |
| `DELETE` | `/api/rooms/:shareId` | Owner header required | Delete a room |

Flight search is limited to 20 requests per minute per client, and other public API endpoints to 90 requests per minute. Tracking responses are cached for 60 seconds by default; `FLIGHT_CACHE_SECONDS` accepts values from 30 to 300. Only the exact room ID and owner credential held by the browser are used to fetch that browser's rooms.

The bundled airline-code directory uses IATA and ICAO pairs from [OpenFlights](https://openflights.org/data.php) under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/), with selected codes checked against [adsbdb](https://www.adsbdb.com/).

## Project layout

```text
server.js                 Express startup
src/app.js                HTTP routes, validation, and access checks
src/adsb.js               Schedule and receiver lookup
src/schedules.js          Dated FlightStats departures and airport information
src/flight-service.js     Provider selection, demo and optional FlightAware adapters
src/database.js           SQLite initialization and migration runner
migrations/               Versioned SQL schema
public/                   Static HTML, CSS, and vanilla JavaScript
```

Useful commands:

```powershell
npm run dev
npm start
npm run migrate
```

## Known limitations

- There are no user accounts or cross-browser owner recovery.
- A share link is unlisted rather than password protected. Anyone with the link can view the room.
- Live receiver coverage varies. A flight outside coverage may have no recent position. FlightAware schedule and arrival fields depend on the configured account and the provider’s response.
- SkyPing serves Leaflet and the geographic background locally.

## Classroom walkthrough

Use Node 20+ and one terminal in this folder. Run `npm ci`, then `npm start`.
Open http://localhost:3000.

1. Choose **Explore flights**, select a scheduled flight, and check the timestamped weather at its arrival airport.
2. Create a room called **Saturday airport pickup** and enter **Arrivals, door 4**. Open the tracking map. Compare the coordinates and ground speed after the cache interval. The receiver feed reports the aircraft’s last observed location.
3. Choose **Copy share link**. Open it in a private browser window on the same laptop to show the guest view. A localhost link works on that laptop only. For a second phone, open the app using the laptop’s reachable LAN address first and copy the link from that origin.
4. In the original browser, edit the status to **Ready for pickup**. Refresh the guest view. In **My flight rooms**, delete the room and refresh the guest link again.
5. For an optional classroom fallback, restart in demo mode and create the canceled example. Its details explain the missing position. The room and pickup plan also work when live weather is unavailable.

The five pages are Home, Explore, My flight rooms, Flight room and Add/Edit room. The backend stores rooms and cached tracking reports in SQLite. The map works offline in demo mode.

The presentation/SkyPing-Slides.pptx file includes the classroom walkthrough and presenter notes.

Explore and shared rooms embed a map for each flight. Airport markers and the dashed line show the planned route. The aircraft marker uses the last reported coordinates. Progress uses straight-line distances when a position and both endpoints are known, or a labeled time estimate for an active flight. Only a reported arrival shows 100%. The airport coordinate index is derived from the public-domain [OurAirports data](https://ourairports.com/data/).
