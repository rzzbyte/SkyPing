// Browser entry point. The URL selects one of the five pages.
import { api, app, escapeHtml, showModeBadge, showTemplate } from "./page.js";
import { renderExplore } from "./explore.js";
import { renderRooms } from "./rooms.js";
import { renderRoom } from "./room.js";
import { renderRoomForm } from "./room-form.js";

// Read the URL and server settings, then display the matching SkyPing page.
async function loadPage() {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const { data: config } = await api("/api/config");
  showModeBadge(config.mode);

  if (path === "/") {
    showTemplate("home-page");
    return;
  }
  if (path === "/explore") {
    markNavigation("explore");
    return renderExplore(config.mode);
  }
  if (path === "/rooms") {
    markNavigation("rooms");
    return renderRooms(config.mode);
  }
  if (path === "/rooms/new") {
    markNavigation("rooms");
    return renderRoomForm(config.mode);
  }
  const edit = path.match(/^\/rooms\/([A-Za-z0-9_-]{32,64})\/edit$/);
  if (edit) {
    markNavigation("rooms");
    return renderRoomForm(config.mode, edit[1]);
  }
  const details = path.match(/^\/room\/([A-Za-z0-9_-]{32,64})$/);
  if (details) return renderRoom(details[1], config.refreshSeconds);

  app.innerHTML = `
    <div class="empty-state">
      <span class="empty-icon" aria-hidden="true">?</span>
      <h1>Page not found</h1>
      <p>This SkyPing page does not exist or its link is incomplete.</p>
      <a class="button button-primary" href="/">Go to SkyPing home</a>
    </div>`;
}

// Mark the current section in the navigation bar.
function markNavigation(page) {
  document.querySelector(`[data-nav="${page}"]`).setAttribute("aria-current", "page");
}

loadPage().catch(error => {
  app.innerHTML = `
    <div class="notice notice-error" role="alert">
      <h1>SkyPing could not load this page</h1>
      <p>${escapeHtml(error.message)}</p>
      <a class="button button-outline" href="/">Return home</a>
    </div>`;
});
