// Explore page. Search by flight number and departure date, then select a flight for a room.
import { api, escapeHtml, modeNote, showTemplate } from "./page.js";
import { boardingDetails, destinationWeather, bindWeatherButtons, positionText, statusClass, arrivalKindLabel } from "./flight-details.js";
import { clearFlightMaps, renderFlightMap } from "./flight-map.js";
import { formatClockTime, formatDateOnly, formatFlightTime, localDateToday } from "./time.js";

// Ignore an older response when the visitor starts a new search.
let latestSearch = 0;

// Display the search form, set its starting date and connect its submit and suggestion controls.
export function renderExplore(mode) {
  showTemplate("explore-page");
  const form = document.querySelector("#search-form");
  form.insertAdjacentHTML("beforebegin", modeNote(mode));
  form.elements.date.value = localDateToday();
  form.addEventListener("submit", event => {
    event.preventDefault();
    searchFlights(form, mode);
  });

  if (mode === "adsb") {
    document.querySelector("#explore-intro").textContent =
      "Find your scheduled flight, even before boarding, or choose a JFK flight below.";
    document.querySelector("#search-hint").textContent =
      "Use the flight number on the ticket (e.g. UA215) and the departure date at the origin airport. Airline callsigns such as UAL215 also work.";
    loadNearbyFlights(form);
  } else {
    document.querySelector("#nearby").remove();
  }

  const query = new URLSearchParams(location.search);
  if (/^\d{4}-\d{2}-\d{2}$/.test(query.get("date"))) form.elements.date.value = query.get("date");
  form.elements.flightNumber.value = query.get("flightNumber") || (mode === "demo" ? "AAL100" : "");
  if (form.elements.flightNumber.value) form.requestSubmit();
}

// Fetch suggested flight numbers and connect each suggestion to a dated search.
async function loadNearbyFlights(form) {
  const nearby = document.querySelector("#nearby");
  try {
    const { data, source, date, asOf, stale } = await api("/api/flights/nearby");
    if (!data.length) {
      nearby.remove();
      return;
    }
    nearby.textContent = source === "departures" ? "JFK scheduled departures" : "Seen near JFK";
    if (stale) nearby.append(" · last checked " + formatClockTime(asOf));
    for (const flightNumber of data) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button button-outline button-small";
      button.textContent = flightNumber;
      button.addEventListener("click", () => {
        form.elements.flightNumber.value = flightNumber;
        form.elements.date.value = date || localDateToday();
        form.requestSubmit();
      });
      nearby.append(button);
    }
  } catch {
    nearby.remove();
  }
}

// Read the number and date from the form, ask Express for matches and handle empty or failed searches.
async function searchFlights(form, mode) {
  const results = document.querySelector("#flight-results");
  const status = document.querySelector("#search-status");
  if (!form.reportValidity()) return;

  const search = ++latestSearch;
  const flightNumber = form.elements.flightNumber.value.trim().toUpperCase();
  const date = form.elements.date.value;
  const query = new URLSearchParams({ flightNumber, date });
  history.replaceState(null, "", "/explore?" + query);
  clearFlightMaps();
  results.innerHTML = `<p class="inline-loading"><span class="spinner" aria-hidden="true"></span>Finding available flights…</p>`;
  status.textContent = "Searching for flights.";
  form.querySelector("button").disabled = true;
  try {
    const result = await api("/api/flights?" + query);
    if (search !== latestSearch) return;
    const flights = result.data.flights.map((flight) => ({ ...flight, flightDate: date }));
    showResults(flights, flightNumber, date, mode);
  } catch (error) {
    if (search !== latestSearch) return;
    results.innerHTML = `
      <div class="notice notice-error" role="alert">
        <strong>Search could not be completed.</strong>
        <p>${escapeHtml(error.message)}</p>
        <p>Please try again. SkyPing does not replace a failed live search with demo data.</p>
      </div>`;
    status.textContent = "Flight search failed.";
  } finally {
    if (search === latestSearch) form.querySelector("button").disabled = false;
  }
}

// Display the search outcome and wire each result to its map, weather and room actions.
function showResults(flights, flightNumber, date, mode) {
  const results = document.querySelector("#flight-results");
  const count = flights.length + (flights.length === 1 ? " flight" : " flights");
  document.querySelector("#search-status").textContent = count + " found.";
  if (!flights.length) {
    const hint = mode === "adsb"
      ? "No matching departure or aircraft observation was found. Check the flight number and local departure date."
      : "Check the flight number and date, or try another date.";
    results.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon" aria-hidden="true">⌕</span>
        <h2>No matching flights found</h2>
        <p>${hint}</p>
      </div>`;
    return;
  }
  results.innerHTML = `
    <div class="results-heading">
      <div><p class="eyebrow">Available instances</p><h2>${count} found for ${escapeHtml(flightNumber)}</h2></div>
      <span class="result-date">${escapeHtml(formatDateOnly(date))}</span>
    </div>
    <div class="flight-list">${flights.map(flightCard).join("")}</div>`;
  results.querySelectorAll(".flight-tracker").forEach((panel, i) => renderFlightMap(panel, flights[i]));
  bindWeatherButtons(results);
  results.querySelectorAll("[data-select-flight]").forEach((button) => {
    button.addEventListener("click", () => {
      const index = Number(button.dataset.selectFlight);
      const selected = flights[index];
      sessionStorage.setItem("skyping.selected-flight", JSON.stringify(selected));
      window.location.assign("/rooms/new");
    });
  });
}

// Build the HTML for one search result, including the button that selects this particular flight.
function flightCard(flight, index) {
  let positionHint = '<p class="position-hint muted-copy">No reported position available for this flight.</p>';
  if (flight.position) {
    const time = formatClockTime(flight.position.timestamp);
    positionHint = `<p class="position-hint"><span class="live-dot"></span> Latest reported position available · ${escapeHtml(time)}</p>`;
  }
  return `
    <article class="flight-card">
      <div class="flight-card-main">
        <div class="flight-card-line">
          <span class="flight-code">${escapeHtml(flight.flightNumber)}</span>
          <span class="status-pill ${statusClass(flight.airlineStatus)}">${escapeHtml(flight.airlineStatus)}</span>
        </div>
        ${routeDetails(flight)}
        ${boardingDetails(flight)}
        ${destinationWeather(flight.destination)}
        ${positionHint}
      </div>
      <div class="flight-card-action">
        <span class="instance-label">Flight instance ${index + 1}</span>
        <button class="button button-outline" type="button" data-select-flight="${index}">Create a room <span aria-hidden="true">→</span></button>
      </div>
      <section class="flight-tracker" aria-label="Route and flight progress"></section>
    </article>
  `;
}

// Describe the route using the airport information supplied for this flight.
function routeDetails(flight) {
  if (flight.providerFlightId.startsWith("adsb:")) {
    return `<h2>${escapeHtml(flight.aircraftType || "Aircraft")} · Receiver observation</h2><p>${escapeHtml(positionText(flight))}</p><p class="small-copy">Route and arrival time unavailable from this feed.</p>`;
  }
  const origin = flight.origin || {};
  const destination = flight.destination || {};
  return `
    <div class="route-display route-display-small">
      <span>${escapeHtml(origin.code || "—")}</span><i aria-hidden="true"></i><span>${escapeHtml(destination.code || "—")}</span>
    </div>
    <div class="route-cities">
      <span>${escapeHtml(origin.city || origin.name || "Origin unavailable")}</span>
      <span>${escapeHtml(destination.city || destination.name || "Destination unavailable")}</span>
    </div>
    <div class="flight-times">
      <span>
        <small>DEPARTURE · ${escapeHtml(origin.timezone || "time zone unavailable")}</small>
        <strong>${escapeHtml(formatFlightTime(flight.departureTime, origin.timezone || "UTC"))}</strong>
      </span>
      <span>
        <small>${escapeHtml(arrivalKindLabel(flight.arrival))} · ${escapeHtml(destination.timezone || "time zone unavailable")}</small>
        <strong>${escapeHtml(formatFlightTime(flight.arrival?.time, destination.timezone || "UTC"))}</strong>
      </span>
    </div>`;
}
