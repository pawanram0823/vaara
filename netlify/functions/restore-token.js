// ═══════ RESTORE TOKEN — safe profile-restore links ═══════
// Replaces the old approach of encoding the entire profile as base64 in the
// URL (?restore=<base64-profile>). That approach exposed household member
// names, diet restrictions, and health conditions in the URL (visible in
// server logs, browser history, WhatsApp link previews, etc.).
//
// New approach: the profile is already saved server-side via profile.js.
// This function issues a short-lived random token that maps to an email
// address. When the recipient loads ?rt=<token>, the client fetches their
// stored profile by email rather than decoding a blob from the URL.
//
// Token lifetime: 72 hours. After that the token is deleted and the link
// stops working. The user can generate a new link at any time.
//
// Old ?restore= links: the client's restore-on-load code still handles them
// for a transitional period (see index.html) — they work once, then the
// user is prompted to save their profile to get a proper server-side backup.
const { getStore } = require("@netlify/blobs");
const crypto = require("crypto");

const allowedOrigins = require("./_allowed-origins");
const { proveEmail, headerKey } = require("./_auth");

const TOKEN_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

function normalizeEmail(email) {
  return (email || "").trim().toLowerCase();
}

exports.handler = async function (event, context) {
  const origin = event.headers.origin || event.headers.referer || "";
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o));
  if (!isAllowed) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }

  const store = getStore({
    name: "vaara-restore-tokens",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });

  // POST /restore-token — issue a token for an email
  if (event.httpMethod === "POST") {
    let body;
    try { body = JSON.parse(event.body); }
    catch (e) { return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) }; }

    const email = normalizeEmail(body.email);
    if (!email || !email.includes("@")) {
      return { statusCode: 400, body: JSON.stringify({ error: "Valid email required" }) };
    }

    // Only the real owner may mint a link for an email: without this, anyone could make a restore link for anyone.
    const proof = await proveEmail(email, { idToken: body.idToken, key: headerKey(event) });
    if (!proof.ok) {
      return { statusCode: 401, body: JSON.stringify({ error: "Sign in with Google to create a restore link" }) };
    }

    const token = crypto.randomBytes(16).toString("hex"); // 32 hex chars
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();

    await store.setJSON(`rt-${token}`, { email, expiresAt, createdAt: new Date().toISOString() });

    return { statusCode: 200, body: JSON.stringify({ ok: true, token }) };
  }

  // GET /restore-token?token=<token> — resolve a token to an email
  if (event.httpMethod === "GET") {
    const params = event.queryStringParameters || {};
    const token = (params.token || "").trim();
    if (!token) {
      return { statusCode: 400, body: JSON.stringify({ error: "token required" }) };
    }

    const record = await store.get(`rt-${token}`, { type: "json" });
    if (!record) {
      return { statusCode: 404, body: JSON.stringify({ error: "Token not found or expired" }) };
    }

    // Check expiry
    if (new Date(record.expiresAt) < new Date()) {
      // Clean up expired token
      try { await store.delete(`rt-${token}`); } catch (e) { /* best-effort */ }
      return { statusCode: 410, body: JSON.stringify({ error: "Link has expired — generate a new one from the app" }) };
    }

    return { statusCode: 200, body: JSON.stringify({ email: record.email }) };
  }

  return { statusCode: 405, body: "Method Not Allowed" };
};
