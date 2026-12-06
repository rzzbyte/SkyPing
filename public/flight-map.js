import { flightProgress } from "./flight-progress.js";

let coordinates;
const maps = new Set();

export function clearFlightMaps() {
  for (const map of maps) map.remove();
  maps.clear();
}

function nearestLongitude(point, reference) {
  if (!point || !reference) return point;
  return [point[0], point[1] + 360 * Math.round((reference[1] - point[1]) / 360)];
}

export async function renderFlightMap(panel, flight, asOf) {
  if (!coordinates) {
    coordinates = fetch("/airports.json").then(response => {
      if (!response.ok) throw Error();
      return response.json();
    }).catch(() => { coordinates = null; return {}; });
  }
  const airports = await coordinates;
  if (!panel?.isConnected) return;
  const origin = airports[flight.origin?.code];
  const destination = nearestLongitude(airports[flight.destination?.code], origin);
  const aircraft = flight.position && nearestLongitude([flight.position.latitude, flight.position.longitude], origin || destination);
  const progress = flightProgress(flight, origin, destination, asOf);
  const strong = document.createElement("strong");
  strong.textContent = progress.percent == null ? progress.label : progress.percent + "%";
  const header = document.createElement("div");
  header.className = "progress-heading";
  header.append("Flight progress", strong);
  panel.append(header);
  if (progress.percent != null) {
    const bar = document.createElement("progress");
    bar.max = 100;
    bar.value = progress.percent;
    bar.setAttribute("aria-label", progress.label);
    const details = document.createElement("small");
    details.textContent = progress.label + (progress.remaining == null ? "" : " · " + progress.remaining.toLocaleString() + " mi to destination");
    panel.append(bar, details);
  }
  const points = [origin, destination, aircraft].filter(Boolean);
  const caption = document.createElement("small");
  if (!window.L || !points.length) {
    caption.textContent = points.length ? "The map could not load." : "Waiting for route coordinates or an aircraft position.";
    panel.append(caption);
    return;
  }
  const frame = document.createElement("div");
  frame.className = "map-frame";
  const container = document.createElement("div");
  container.className = "flight-map";
  container.setAttribute("aria-label", "Map for " + flight.flightNumber);
  frame.append(container);
  panel.append(frame, caption);
  const routeNote = origin && destination ? "The dashed line connects the two airports. " : "";
  caption.textContent = routeNote + (aircraft ? "The plane marks the last reported position." : "No aircraft position reported.");
  const L = window.L;
  const map = L.map(container, { scrollWheelZoom: false });
  maps.add(map);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }).once("tileerror", () => { caption.textContent += " Some map tiles are unavailable."; }).addTo(map);
  if (origin && destination) {
    L.polyline([origin, destination], { color: "#086d6d", weight: 2, dashArray: "5 6", interactive: false }).addTo(map);
  }
  for (const [point, airport] of [[origin, flight.origin], [destination, flight.destination]]) {
    if (!point) continue;
    const label = document.createElement("span");
    label.textContent = airport.code;
    L.circleMarker(point, { radius: 5, color: "#095958", fillColor: "white", fillOpacity: 1, weight: 2 })
      .addTo(map).bindTooltip(label, { permanent: true, direction: "top" });
  }
  if (aircraft) {
    const symbol = document.createElement("span");
    symbol.textContent = "✈";
    if (Number.isFinite(flight.position.heading)) {
      symbol.style.transform = `rotate(${flight.position.heading - 90}deg)`;
    }
    const icon = L.divIcon({ className: "aircraft-icon", html: symbol, iconSize: [28, 28], iconAnchor: [14, 14] });
    L.marker(aircraft, { icon, title: "Last reported aircraft position" }).addTo(map).bindPopup("Last reported aircraft position");
  }
  map.fitBounds(points, { padding: [32, 30], maxZoom: points.length === 1 ? 7 : 9 });
}
