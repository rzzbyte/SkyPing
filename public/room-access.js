// Room access in the browser. The share link is public. The private owner key stays in local storage.
import { api } from "./page.js";

const OWNER_STORAGE_KEY = "skyping.owner-rooms.v1";

// Copy the view-only URL, or show a copyable link if clipboard access fails.
export async function shareRoom(shareId, button) {
  const link = `${window.location.origin}/room/${encodeURIComponent(shareId)}`;
  try {
    await navigator.clipboard.writeText(link);
    button.textContent = "Link copied";
    document.querySelector("#action-status").textContent = "View-only link copied.";
  } catch {
    window.prompt("Copy this view-only share link:", link);
  }
}

// Read this browser’s stored room IDs and keys and discard malformed entries.
export function readOwnerReferences() {
  try {
    const parsed = JSON.parse(localStorage.getItem(OWNER_STORAGE_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(item => typeof item?.shareId === "string" && typeof item.credential === "string");
  } catch {
    return [];
  }
}

// Find the saved owner key for this room in this browser.
export function getOwnerReference(shareId) {
  return readOwnerReferences().find((item) => item.shareId === shareId) || null;
}

// Store the room ID with its private key so its creator can return to edit it.
export function saveOwnerReference(shareId, credential) {
  const references = readOwnerReferences().filter((item) => item.shareId !== shareId);
  references.push({ shareId, credential });
  localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(references));
}

// Remove a room from this browser’s saved list.
export function removeOwnerReference(shareId) {
  const references = readOwnerReferences().filter((item) => item.shareId !== shareId);
  localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(references));
}

// Try a temporary write so the form can warn if the browser cannot keep the owner key.
export function canStoreOwnerReferences() {
  try {
    const key = "skyping.storage-check";
    localStorage.setItem(key, "ok");
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

// Only owner requests include this header. Guests use the share ID alone.
export function ownerHeaders(owner) {
  return { Authorization: `Bearer ${owner.credential}` };
}

// Send the owner key to Express and return the room details used by the editor and saved list.
export async function loadOwnedRoom(owner) {
  const { data } = await api(`/api/rooms/${encodeURIComponent(owner.shareId)}/owner`, {
    headers: ownerHeaders(owner)
  });
  return data.room;
}
