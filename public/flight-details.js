// Flight details shared by Explore and room pages, including weather at the arrival airport.
import { api, escapeHtml } from "./page.js";
import { formatFlightTime } from "./time.js";

// Build the weather button using the arrival airport’s station or airport code.
export function destinationWeather(airport) {
  if (!airport?.code) return "";
  const label = airport.city ? airport.city + " (" + airport.code + ")" : airport.code;
  return `
    <div class="airport-weather">
      <button class="text-button" type="button" data-weather="${escapeHtml(airport.station || airport.code)}"
              data-timezone="${escapeHtml(airport.timezone || "UTC")}">Weather at ${escapeHtml(label)}</button>
      <p role="status"></p>
    </div>`;
}

// Connect each weather button in the displayed section to its airport lookup.
export function bindWeatherButtons(container) {
  for (const button of container.querySelectorAll("[data-weather]")) {
    button.addEventListener("click", () => showWeather(button));
  }
}

// Fetch weather for the clicked airport and show the observation or error beside its button.
async function showWeather(button) {
  const output = button.nextElementSibling;
  button.disabled = true;
  output.textContent = "Checking airport weather…";
  try {
    const { data, stale } = await api(`/api/weather/${encodeURIComponent(button.dataset.weather)}`);
    if (!data) {
      output.textContent = "No recent observation is available at this airport.";
      return;
    }
    const source = stale ? "Last available NOAA report" : "NOAA";
    const time = formatFlightTime(data.time, button.dataset.timezone || "UTC");
    output.textContent = `${source} · ${data.station} · ${time} · ${data.temperature ?? "—"} °C · Wind ${data.wind ?? "—"} kt`;
  } catch (error) {
    output.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

// Format signed coordinates as degrees with north, south, east and west labels.
export function coordinatesText(position) {
  const { latitude, longitude } = position;
  return Math.abs(latitude).toFixed(3) + "° " + (latitude < 0 ? "S" : "N") + ", " +
    Math.abs(longitude).toFixed(3) + "° " + (longitude < 0 ? "W" : "E");
}

// Combine the reported location with altitude and speed when the source supplies them.
export function positionText(flight) {
  const pos = flight.position;
  if (!pos) return "Position unavailable";
  const parts = ["Aircraft position: " + coordinatesText(pos)];
  if (pos.altitudeHundredsOfFeet != null) parts.push(Math.round(pos.altitudeHundredsOfFeet * 100).toLocaleString() + " ft");
  if (pos.groundspeedKnots != null) parts.push(pos.groundspeedKnots + " kt");
  return parts.join(" · ");
}

// Show the departure gate, terminal and schedule link when the flight has a published schedule.
export function boardingDetails(flight, showTime = false) {
  if (!flight.scheduleUrl) return "";
  const airportDetails = [flight.origin.terminal && "Terminal " + flight.origin.terminal,
    flight.origin.gate ? "Gate " + flight.origin.gate : "Gate unavailable"].filter(Boolean).join(" · ");
  return `<p><strong>Departure</strong> · ${showTime ? escapeHtml(formatFlightTime(flight.departureTime, flight.origin.timezone)) + " · " : ""} ${escapeHtml(airportDetails)}</p>
    <p class="small-copy"><a href="${escapeHtml(flight.scheduleUrl)}" target="_blank" rel="noreferrer">FlightStats schedule and status</a></p>`;
}

// Choose the CSS color class for the flight’s status badge.
export function statusClass(status = "") {
  const lower = status.toLowerCase();
  if (lower.includes("cancel")) return "status-canceled";
  if (lower.includes("land") || lower.includes("complete") || lower.includes("arriv")) return "status-landed";
  if (lower.includes("air") || lower.includes("route")) return "status-airborne";
  return "status-scheduled";
}

// Tell the reader whether the displayed arrival time is scheduled, estimated or actual.
export function arrivalKindLabel(arrival) {
  if (!arrival?.time) return "Arrival estimate unavailable";
  if (arrival.kind === "actual") return "Actual arrival";
  if (arrival.kind === "estimated") return "Estimated arrival";
  return "Scheduled arrival";
}
