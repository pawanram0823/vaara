// Shared proof-of-identity helpers. Before this existed, "knowing someone's email" was treated as being
// that person: profile.js, household-link.js and restore-token.js all took an email from the request and
// believed it. Now an email is only trusted when the caller proves they own it, one of two ways:
//   1. A Google ID token, checked with Google itself (signature, audience, expiry, verified email).
//   2. An owner key: a random secret the server hands to the real owner the first time they prove (1),
//      kept on their device and sent back in the x-vaara-key header. It does not expire in an hour the
//      way a Google token does, so ordinary saves keep working.
// A profile that has never been "claimed" by a Google sign-in stays on the old email-only behaviour, so
// nobody who signed up before this change is locked out. It becomes protected the next time they sign in.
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
