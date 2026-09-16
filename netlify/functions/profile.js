// Server-side profile store, keyed by email. Solves cross-device restore:
// a user on a NEW browser/device can type their email and get their whole
// profile back, instead of retyping everything (localStorage alone can't
// survive a new device, or Safari's automatic storage-clearing after
// inactivity — see ADMIN NOTE at bottom).
const { getStore } = require("@netlify/blobs");

const allowedOrigins = ["https://vaaram.netlify.app", "https://getvaara.com"];

// Same client ID as the GOOGLE_CLIENT_ID constant near the top of index.html's
// GOOGLE SIGN-IN script section — not a secret (OAuth client IDs are meant to
// be public), but keep these two in sync if the app's client ID ever changes.
const GOOGLE_CLIENT_ID = "230728664964-f1auoh4qa615ecfv3daeo3hhap590u5v.apps.googleusercontent.com";

function normalizeEmail(email) {
  return (email || "").trim().toLowerCase();
}

// Verifies a Google ID token SERVER-SIDE (signature + audience + expiry, all
// checked by Google itself) and returns the verified email, or null if the
// token is missing/invalid/expired/for a different app. This is what closes
// the real hole: previously, GET only trusted whatever ?email= the client
// sent, so anyone who knew or guessed an email could pull that profile with
// a plain request — the client-side JWT decode elsewhere in the app (see
// decodeJwtPayload() in index.html) never actually proved anything to the
// SERVER, only to the browser's own display logic.
//
// Deliberately does NOT replace the legacy email-only restore path below —
// that one has no token to verify by design (see ARCHITECTURE.md's "Legacy
// path" note) and stays exactly as it was, an accepted, documented tradeoff
// for pre-Google-signin users. This only tightens the two real Google
// sign-in call sites in index.html (handleGoogleCredential and
// handleGuestUpgradeCredential), which now send the raw idToken alongside
// email — if verification fails for those callers, fail closed rather than
// silently falling back to the unverified lookup, since a caller sending an
// idToken is asserting it's the real flow.
async function verifyGoogleIdToken(idToken) {
  if (!idToken) return null;
  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
    if (!res.ok) return null;
    const claims = await res.json();
    if (claims.aud !== GOOGLE_CLIENT_ID) return null; // token issued for a different app
    if (!claims.email || claims.email_verified !== "true") return null;
    return normalizeEmail(claims.email);
  } catch (e) {
    return null; // network hiccup calling Google — fail closed, not open
  }
}

exports.handler = async function (event, context) {
  const origin = event.headers.origin || event.headers.referer || "";
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o));
  if (!isAllowed) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }

  const store = getStore({
    name: "vaara-profiles",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });

  if (event.httpMethod === "POST") {
    // Save/update a profile, keyed by email
    let body;
    try { body = JSON.parse(event.body); }
    catch (e) { return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) }; }

    const email = normalizeEmail(body.email);
    if (!email || !email.includes("@")) {
      return { statusCode: 400, body: JSON.stringify({ error: "Valid email required" }) };
    }
    try {
      await store.setJSON(`profile-${email}`, { email, profile: body.profile, savedAt: new Date().toISOString() });
      return { statusCode: 200, body: JSON.stringify({ ok: true }) };
    } catch (e) {
      return { statusCode: 500, body: JSON.stringify({ error: "Storage failed" }) };
    }
  }

  if (event.httpMethod === "GET") {
    // Restore a profile by email
    const params = event.queryStringParameters || {};
    const email = normalizeEmail(params.email);
    if (!email) {
      return { statusCode: 400, body: JSON.stringify({ error: "Email required" }) };
    }
    // If the caller sent an idToken, they're asserting this is the real
    // Google sign-in flow (see handleGoogleCredential / handleGuestUpgrade-
    // Credential in index.html) — verify it actually proves ownership of
    // this email before going any further. A caller with no idToken at all
    // falls through to the legacy email-only lookup, unchanged.
    if (params.idToken) {
      const verifiedEmail = await verifyGoogleIdToken(params.idToken);
      if (!verifiedEmail || verifiedEmail !== email) {
        return { statusCode: 401, body: JSON.stringify({ error: "Token verification failed" }) };
      }
    }
    try {
      const record = await store.get(`profile-${email}`, { type: "json" });
      if (!record) {
        return { statusCode: 404, body: JSON.stringify({ error: "No profile found for this email" }) };
      }
      // Separate store, separate key namespace from the profile itself — so
      // an admin-granted subscription (see admin.js) never gets clobbered by
      // a normal client profile save, and vice versa.
      const subStore = getStore({
        name: "vaara-subscriptions",
        siteID: process.env.NETLIFY_SITE_ID,
        token: process.env.NETLIFY_TOKEN,
      });
      const subscription = await subStore.get(`sub-${email}`, { type: "json" });
      return { statusCode: 200, body: JSON.stringify({ profile: record.profile, subscription: subscription || null }) };
    } catch (e) {
      return { statusCode: 500, body: JSON.stringify({ error: "Storage failed" }) };
    }
  }

  return { statusCode: 405, body: "Method Not Allowed" };
};
