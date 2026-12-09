// Room access in the browser. The share link is public. The private owner key stays in local storage.
import { api } from "./page.js";

const OWNER_STORAGE_KEY = "skyping.owner-rooms.v1";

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

export function readOwnerReferences() {
  try {
    const parsed = JSON.parse(localStorage.getItem(OWNER_STORAGE_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(item => typeof item?.shareId === "string" && typeof item.credential === "string");
  } catch {
    return [];
  }
}

export function getOwnerReference(shareId) {
  return readOwnerReferences().find((item) => item.shareId === shareId) || null;
}

export function saveOwnerReference(shareId, credential) {
  const references = readOwnerReferences().filter((item) => item.shareId !== shareId);
  references.push({ shareId, credential });
  localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(references));
}

export function removeOwnerReference(shareId) {
  const references = readOwnerReferences().filter((item) => item.shareId !== shareId);
  localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(references));
}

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

export async function loadOwnedRoom(owner) {
  const { data } = await api(`/api/rooms/${encodeURIComponent(owner.shareId)}/owner`, {
    headers: ownerHeaders(owner)
  });
  return data.room;
}
