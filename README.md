# SkyPing

**Pratham Patel and Riwaz Shreshta**

SkyPing helps someone planning an airport pickup. A traveler searches for a flight, saves it in a room with a pickup note, and shares a link. The person meeting them can open that link to check the flight and the pickup plan.

## Run it

Use Node.js 20 or newer. In the SkyPing folder, run:

```sh
npm ci
npm start
```

Open [SkyPing on this computer](http://localhost:3000). For development, `npm run dev` restarts the server when JavaScript files change. The first start creates `data/skyping.sqlite`. Run one server per database file.

## Code to open during the presentation

| On screen | Where to look | What to explain |
| --- | --- | --- |
| Home and Explore | [Page templates](public/index.html), [searchFlights](public/explore.js) | HTML collects the flight number and date. JavaScript sends them to Express and renders the results. |
| Flight result | [Flight API](src/app.js), [schedule and position lookup](src/adsb.js), [progress](public/flight-progress.js) | The schedule supplies the route. A recent matching aircraft observation can add a position to the map. |
| Create a room | [saveRoom](public/room-form.js), [room routes](src/rooms.js), [SQLite queries](src/database.js) | Submitting the pickup form sends a POST request. The server checks the flight and inserts the pickup plan into SQLite. |
| Open the link as a guest | [Shared room](public/room.js), [public and owner routes](src/rooms.js) | A guest can see the plan and refresh the tracking data using the share ID. |
| Edit and delete as owner | [Browser owner key](public/room-access.js), [server key check](src/owner-auth.js), [saved rooms](public/rooms.js) | The creating browser sends its private key with a change. Express checks the key before updating or deleting the row. |

For a two-person demo, one presenter can show the search, map and destination weather. Hand over when a flight has been selected. The second presenter can create the pickup room, open the shared link in a private window, then return to the original browser to edit and delete.

## If someone points at a function

Start with three questions. Who calls it? What does it receive? What can it return?

**Example: `readAircraft(row, reportTime)` in [src/adsb.js](src/adsb.js).** A receiver can see many planes at once. The `observations` function downloads the report, then calls `readAircraft` once for each plane in the list.

1. **Identify the plane.** `row.flight` is its radio callsign, such as `SWA4918`. `.trim()` removes padding and `.toUpperCase()` makes comparisons consistent. `row.hex` identifies the aircraft. The two patterns check that both identifiers have the expected format.
2. **Check where and when it was seen.** Latitude and longitude must be valid. `seen_pos` tells us how many seconds before the report the position was observed. If the report was stamped 12:00:00 and `seen_pos` is 8, the marker belongs to 11:59:52. Multiplying by 1,000 converts seconds to milliseconds.
3. **Decide what the caller gets.** A bad or old position returns `null`. A usable row returns a flight object with coordinates, observation time, and any available speed, heading and altitude. A receiver-only record leaves the route and arrival time empty. The schedule lookup supplies those separately.
4. **Follow the result.** In `report.ac.map(...).filter(Boolean)`, `.map()` runs the conversion for every aircraft and `.filter(Boolean)` removes the rejected rows. A matching observation can then supply the plane marker on a scheduled flight.

**Other lines you may be asked about**

| When you see | What to say |
| --- | --- |
| `await fetch(...)` | This function waits for the HTTP response. Other requests can still run while it waits. |
| `flight.position?.latitude` | Read latitude if a position exists. An absent position produces `undefined`. |
| `value ?? fallback` | Use the fallback only if the value is missing. Zero remains a valid speed or temperature. |
| `WHERE share_id = ?` | SQLite binds the supplied room ID to the placeholder so it is treated as data. |
| `next()` in the owner check | The key matched, so Express can run the handler that edits or deletes the room. |

## Follow one room through the code

1. **Show the page.** `public/index.html` contains the header, navigation, Home page and HTML forms for searching and editing. All pages use `public/styles.css`. In `public/app.js`, the URL decides which page to display.
2. **Find a flight.** On Explore, `public/explore.js` reads the flight number and departure date from the form. It calls `GET /api/flights` with the shared `fetch()` helper in `public/page.js`. In `src/app.js`, Express validates the search and asks the flight provider for results. The page displays the returned flights.
3. **Save the pickup plan.** The traveler chooses a flight and fills out the room form. Its submit handler in `public/room-form.js` sends the title, note, status and selected flight to `POST /api/rooms`. In `src/rooms.js`, Express validates the form, verifies the flight, and asks `src/database.js` to insert the room into SQLite.
4. **Read and share it.** The server returns a share ID and a private edit credential. The browser saves these together in local storage. `public/rooms.js` uses those references to list this browser’s rooms. A guest opens `/room/<shareId>`, where `public/room.js` fetches the room details and tracking update. The share link contains only the share ID.
5. **Edit or delete it.** The same form sends a `PATCH` request when editing. The Delete button on My flight rooms sends a `DELETE` after confirmation. Express checks the browser’s private credential before changing the database. Clearing browser storage loses that browser’s management access.

The five class pages are **Home**, **Explore flights**, **My flight rooms**, **Flight room**, and **Add/Edit room**. `server.js` starts the one Express server that serves both the pages and the API.

## What SQLite stores

The SQL for the two application tables is in `migrations/001_initial.sql`. The server runs SQLite through the `sql.js` npm package and saves changes to the database file.

- **rooms** has one row per saved pickup plan. It holds the flight number and date, provider flight ID, a saved flight report, title, pickup note, traveler status, share ID, owner credential hash and timestamps.
- **tracking_cache** holds the most recent successful tracking response for each provider flight ID, when it was fetched and when to check again. Rooms following the same flight can reuse this report.
- **schema_migrations** records which SQL setup files have run. Opening an existing database keeps its rooms and share links.

## Flight data, maps and weather

The default mode, `adsb`, works without an API key and needs internet for fresh data.

- **Schedule.** `src/schedules.js` reads the public FlightStats tracker for the local departure date. It supplies the route, times, flight status and published gate or terminal. Explore can also suggest flights from the JFK departure board. Changes to the provider’s pages can affect lookup. [FlightStats tracker](https://www.flightstats.com/v2/flight-tracker/search)
- **Position.** `src/adsb.js` looks for a recent receiver report. To add a position to a scheduled flight it checks the active leg, callsign and aircraft registration. A flight with only receiver data shows its observed position and time. Suggestions identify the data source. [ADS-B.lol API](https://api.adsb.lol/docs) · [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/)
- **Map and progress.** `public/flight-map.js` uses Leaflet to draw the route and last reported position over a local map. `public/flight-progress.js` uses distance when possible, or shows a labeled time estimate for an active flight. A reported arrival shows 100%. Geography and airport coordinates ship with the app. [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) · [OurAirports](https://ourairports.com/data/)
- **Weather.** `src/weather.js` gets the latest NOAA observation for the destination station. SkyPing retries a temporary failure once. If a recent report for that station is available, the page can show its observation time and identify it as the last available report. [NOAA Aviation Weather](https://aviationweather.gov/data/api/)
- **Coverage.** A flight can have a published schedule before takeoff or outside receiver coverage. In either case the pickup room still works. Airline callsign matching uses the bundled airline directory. [OpenFlights data](https://openflights.org/data.php) · [adsbdb](https://www.adsbdb.com/)

## API routes

| What the browser needs | Express route |
| --- | --- |
| Read data mode and refresh interval | `GET /api/config` |
| Find flights for a departure date | `GET /api/flights?flightNumber=UA215&date=YYYY-MM-DD` |
| Suggest flights near JFK or on its departure board | `GET /api/flights/nearby` |
| Read an airport’s weather | `GET /api/weather/:station` |
| Create a room | `POST /api/rooms` |
| Read or refresh a shared room | `GET /api/rooms/:shareId` or `POST /api/rooms/:shareId/refresh` |
| Load a room in its owner’s list or editor | `GET /api/rooms/:shareId/owner` |
| Save edits or delete a room | `PATCH /api/rooms/:shareId` or `DELETE /api/rooms/:shareId` |

The browser reads the `data` field on success and `error.message` on failure. For owner actions it sends an `Authorization: Bearer` header. Only a salted hash of the private credential is saved on the server. Anyone with the public link can view the room.

## Optional settings

Copy `.env.example` to `.env`, change the settings you want and restart the server.

- `FLIGHT_DATA_MODE=demo` supplies labeled offline examples for scheduled, airborne, landed, canceled and missing-position flights. Airport weather still uses NOAA.
- `FLIGHT_DATA_MODE=live` uses FlightAware. Set `AEROAPI_KEY` on the server for this mode. `src/flight-service.js` selects the data source. FlightAware lookups use its supported date window. [FlightAware AeroAPI](https://static.flightaware.com/rsrc/aeroapi/aeroapi-openapi.yml)
- `DATABASE_PATH` changes the SQLite file location. `FLIGHT_CACHE_SECONDS` sets how long a room reuses tracking data before checking again (30–300 seconds, default 60). Flight searches allow 20 requests per minute per client. Other rate-limited API routes share a limit of 90 per minute.

## Present it

Open Explore, choose a flight and check its destination weather. Create a room with a pickup note such as “Arrivals, door 4.” Copy its share link and open it in a private window to show the guest view. In the original window, change the traveler status, then refresh the guest view to show the update. Finish by deleting the room from My flight rooms.

A localhost link works on the presenting computer. To demonstrate on a second device, first open SkyPing at the computer’s reachable LAN address and copy the share link from there. The class slides and presenter notes are in [the SkyPing presentation](presentation/SkyPing-Slides.pptx).
