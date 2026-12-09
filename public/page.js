// Shared browser helpers for HTML templates, API requests and status messages.
export const app = document.querySelector("#app");

// Each page copies its HTML template into the main content area.
export function showTemplate(id) {
  const template = document.getElementById(id);
  app.replaceChildren(template.content.cloneNode(true));
}

export async function api(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers
      }
    });
  } catch {
    throw new Error("Could not reach SkyPing. Check your connection and try again.");
  }
  if (response.status === 204) return { data: null };
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("SkyPing returned an unreadable response. Please try again.");
  }
  if (!response.ok) throw new Error(body.error?.message || "SkyPing could not complete that request.");
  return body;
}

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

export function showModeBadge(mode) {
  const badge = document.querySelector("#mode-badge");
  badge.hidden = false;
  badge.textContent = mode === "demo" ? "DEMO DATA" : "LIVE DATA";
  badge.classList.toggle("live-badge", mode !== "demo");
}

export function adsbCredit() {
  return 'Aircraft observations from <a href="https://adsb.lol/">ADS-B.lol</a> · <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL</a>';
}

export function modeNote(mode) {
  if (mode === "adsb") return `<div class="notice notice-live"><strong>LIVE FLIGHT DATA</strong><span>Schedules from FlightStats · ${adsbCredit()}</span></div>`;
  return mode === "demo"
    ? `<div class="notice notice-demo"><strong>DEMO MODE</strong><span>Example flight data is clearly labeled and is not live aircraft tracking.</span></div>`
    : `<div class="notice notice-live"><strong>FLIGHTAWARE AEROAPI</strong><span>Live flight data depends on your configured AeroAPI access and current provider availability.</span></div>`;
}

export function showSuccess(message) {
  const notice = document.createElement("p");
  notice.className = "notice notice-live";
  notice.setAttribute("role", "status");
  notice.textContent = message;
  app.prepend(notice);
}
