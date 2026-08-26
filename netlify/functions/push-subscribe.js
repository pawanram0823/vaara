// Stores a browser's Push API subscription object so send-push.js can later
// wake that browser up with a notification. Called from index.html the
// moment someone grants notification permission — see subscribeToPush() in
// the client. Keyed by email when we have one (so a returning user on the
// same device doesn't pile up duplicate subscriptions), falling back to the
// subscription's own endpoint URL as the key for guests with no email yet.
const { getStore } = require("@netlify/blobs");

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method not allowed" };
  }
  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch (e) {
    return { statusCode: 400, body: "Invalid JSON" };
  }
  const { subscription, email } = body;
  if (!subscription || !subscription.endpoint || !subscription.keys) {
    return { statusCode: 400, body: "Missing subscription object" };
  }
  const store = getStore({
    name: "vaara-push-subscriptions",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });
  // Hash the endpoint for a safe, bounded key — endpoints can be long and
  // contain characters that don't belong in a blob key.
  const crypto = require("crypto");
  const endpointHash = crypto.createHash("sha256").update(subscription.endpoint).digest("hex").slice(0, 24);
  const key = email ? `email-${email.trim().toLowerCase()}` : `anon-${endpointHash}`;
  await store.setJSON(key, {
    subscription,
    email: email || null,
    endpointHash,
    updatedAt: new Date().toISOString(),
  });
  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
