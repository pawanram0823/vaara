// Small shared helpers. guest-board.js uses safeEqual and newKey for party-board host keys.
// (An earlier version also proved identity by Google sign-in for profiles; that was reverted, profiles are email-only again.)
const crypto = require("crypto");
const { getStore } = require("@netlify/blobs");

// Same client id as GOOGLE_CLIENT_ID in js/auth.js. Not a secret.
const GOOGLE_CLIENT_ID = "230728664964-f1auoh4qa615ecfv3daeo3hhap590u5v.apps.googleusercontent.com";

function normalizeEmail(email) {
  return (email || "").trim().toLowerCase();
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a == null ? "" : a)), y = Buffer.from(String(b == null ? "" : b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function newKey() {
  return crypto.randomBytes(24).toString("hex");
}

function profileStore() {
  return getStore({ name: "vaara-profiles", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
}

// -> the verified, lower-cased email, or null. Fails closed on any problem.
async function verifyGoogleIdToken(idToken) {
  if (!idToken) return null;
  try {
    const res = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken));
    if (!res.ok) return null;
    const claims = await res.json();
    if (claims.aud !== GOOGLE_CLIENT_ID) return null;
    if (!claims.email || claims.email_verified !== "true") return null;
    return normalizeEmail(claims.email);
  } catch (e) {
    return null;
  }
}

function headerKey(event) {
  const h = (event && event.headers) || {};
  return String(h["x-vaara-key"] || "");
}

// Does this request prove it is `email`? -> { ok, via: "google" | "key" | null }
// A bad Google token is a hard no (the caller claimed the real flow and failed it); it never falls back to the key.
async function proveEmail(email, { idToken, key } = {}) {
  email = normalizeEmail(email);
  if (!email) return { ok: false, via: null };
  if (idToken) {
    const verified = await verifyGoogleIdToken(idToken);
    return verified && verified === email ? { ok: true, via: "google" } : { ok: false, via: null };
  }
  if (key) {
    try {
      const record = await profileStore().get("profile-" + email, { type: "json" });
      if (record && record.ownerKey && safeEqual(record.ownerKey, key)) return { ok: true, via: "key" };
    } catch (e) { /* fall through */ }
  }
  return { ok: false, via: null };
}

module.exports = { GOOGLE_CLIENT_ID, normalizeEmail, safeEqual, newKey, profileStore, verifyGoogleIdToken, headerKey, proveEmail };
