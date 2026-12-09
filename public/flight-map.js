// Draw the route, reported position and progress using Leaflet and the bundled map data.
import { flightProgress } from "./flight-progress.js";

let coordinates;
let geography;
const maps = new Set();

// Release Leaflet maps when the page replaces its results.
export function clearFlightMaps() {
  for (const map of maps) map.remove();
  maps.clear();
}

// Move a point to the nearest map copy so routes crossing the date line stay together.
function nearestLongitude(point, reference) {
  if (!point || !reference) return point;
  return [point[0], point[1] + 360 * Math.round((reference[1] - point[1]) / 360)];
}

// Load the bundled geographic outlines and draw them behind the flight markers.
async function drawGeography(map, caption) {
  const L = window.L;
  try {
    geography ??= fetch("/geography.json").then(response => {
      if (!response.ok) throw new Error("Missing map geography");
      return response.json();
    }).catch(error => { geography = null; throw error; });
    const data = await geography;
    if (!maps.has(map)) return;
    const styles = {
      land: { color: "#86a395", fillColor: "#eaf0df", weight: 1, fillOpacity: 1 },
      region: { color: "#afbaaa", weight: 1 },
      border: { color: "#879889", weight: 1.2 },
      lake: { color: "#9dbec8", fillColor: "#d6eaf0", weight: 0.6, fillOpacity: 1 }
    };
    map.createPane("geography").style.zIndex = 250;
    const copies = new Map();
    // Add or remove copies of the geographic background as the user pans across the date line.
    function drawVisibleWorlds() {
      const bounds = map.getBounds();
      const first = Math.floor((bounds.getWest() + 180) / 360);
      const last = Math.floor((bounds.getEast() + 180) / 360);
      for (const [world, layer] of copies) {
        if (world < first || world > last) {
          layer.remove();
          copies.delete(world);
        }
      }
      for (let world = first; world <= last; world++) {
        if (copies.has(world)) continue;
        const layer = L.geoJSON(data, {
          pane: "geography", interactive: false,
          style: feature => styles[feature.properties.kind],
          coordsToLatLng: ([lon, lat]) => L.latLng(lat, lon + world * 360)
        }).addTo(map);
        copies.set(world, layer);
      }
    }
    drawVisibleWorlds();
    map.on("moveend", drawVisibleWorlds);
  } catch {
    if (maps.has(map)) caption.textContent += " The geographic background could not load.";
  }
}

// Progress can still be shown when a map or aircraft position is unavailable.
function showFlightProgress(panel, flight, origin, destination, asOf) {
  const reportTime = flight.scheduleAsOf ? Date.parse(flight.scheduleAsOf) : asOf;
  const progress = flightProgress(flight, origin, destination, reportTime);
  if (flight.scheduleAsOf) {
    const notice = document.createElement("small");
    notice.textContent = "Showing the saved schedule from " + new Date(flight.scheduleAsOf).toLocaleTimeString() + ".";
    panel.append(notice);
  }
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
}

// Look up airport coordinates, draw the available points and fit them into one map view.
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
  showFlightProgress(panel, flight, origin, destination, asOf);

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
  const map = L.map(container, { scrollWheelZoom: false, minZoom: 2, maxZoom: 9 });
  maps.add(map);
  map.attributionControl.addAttribution('<a href="https://www.naturalearthdata.com/">Natural Earth</a>');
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
  await drawGeography(map, caption);
}
