// Owner access on the server. Compare the submitted key with the hash saved for this room.
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);

export function createOwnerCredential() {
  return randomBytes(32).toString("base64url");
}

export async function hashOwnerCredential(credential) {
  const salt = randomBytes(16);
  const key = await scrypt(credential, salt, 64);
  return `scrypt$${salt.toString("base64url")}$${Buffer.from(key).toString("base64url")}`;
}

export async function verifyOwnerCredential(credential, storedHash) {
  if (typeof credential !== "string" || !credential || typeof storedHash !== "string") return false;
  const [algorithm, saltText, hashText] = storedHash.split("$");
  if (algorithm !== "scrypt" || !saltText || !hashText) return false;

  const salt = Buffer.from(saltText, "base64url");
  const expected = Buffer.from(hashText, "base64url");
  if (!salt.length || expected.length !== 64) return false;
  const actual = Buffer.from(await scrypt(credential, salt, expected.length));
  return timingSafeEqual(actual, expected);
}

export function getBearerCredential(request) {
  const value = request.get("authorization") || "";
  const match = /^Bearer ([A-Za-z0-9_-]{32,64})$/.exec(value);
  return match?.[1] || null;
}

export async function requireOwner(request, response, next) {
  const credential = getBearerCredential(request);
  try {
    if (credential && await verifyOwnerCredential(credential, request.room.ownerTokenHash)) return next();
  } catch {
    return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "SkyPing could not verify owner access." } });
  }
  response.status(401).json({ error: { code: "OWNER_AUTH_REQUIRED", message: "Owner access is required for this action." } });
}
