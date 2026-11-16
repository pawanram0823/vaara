// Small per-IP rate limit for the endpoints that spend money (AI calls). One tiny record per IP, reset when the
// window rolls over, so storage never grows. If the store itself fails the request is let through: a storage
// hiccup must never lock real parents out of the app.
function clientIp(event) {
  const h = (event && event.headers) || {};
  return String(h["x-nf-client-connection-ip"] || h["x-forwarded-for"] || "unknown").split(",")[0].trim().replace(/[^a-zA-Z0-9.:]/g, "").slice(0, 45) || "unknown";
}

// -> true when this caller has gone over `max` calls in the last `windowMs`
async function overLimit(event, bucket, max, windowMs) {
  try {
    const { getStore } = require("@netlify/blobs"); // inside the try: if storage is unavailable the request is let through
    const store = getStore({ name: "vaara-rate-limits", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
    const key = bucket + "-" + clientIp(event);
    const win = Math.floor(Date.now() / windowMs);
    const rec = await store.get(key, { type: "json" });
    const n = rec && rec.w === win ? rec.n : 0;
    if (n >= max) return true;
    await store.setJSON(key, { w: win, n: n + 1 });
    return false;
  } catch (e) {
    return false;
  }
}

const TOO_MANY = { statusCode: 429, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "Too many requests. Please wait a few minutes and try again." }) };

module.exports = { overLimit, clientIp, TOO_MANY };
