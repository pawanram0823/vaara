// Server-side profile store, keyed by email. Solves cross-device restore:
// a user on a NEW browser/device can type their email and get their whole
// profile back, instead of retyping everything (localStorage alone can't
// survive a new device, or Safari's automatic storage-clearing after
// inactivity — see ADMIN NOTE at bottom).
const { getStore } = require("@netlify/blobs");

const allowedOrigins = ["https://vaaram.netlify.app"];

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
    const email = normalizeEmail((event.queryStringParameters || {}).email);
    if (!email) {
      return { statusCode: 400, body: JSON.stringify({ error: "Email required" }) };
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
