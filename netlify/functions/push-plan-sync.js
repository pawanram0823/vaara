// Called from the PWA whenever someone's plan changes (or they change their
// reminder settings) and they have "Remind me to send today's plan to my
// cook" switched on. Stores a small copy of the plan so send-push-reminders.js
// can send a reminder that says what's actually being cooked, without
// reimplementing plan generation on the server (that logic stays in
// index.html). Turning the reminder off deletes the stored copy.
//
// Safety: the caller must present the same push subscription endpoint that
// push-subscribe.js stored for that email. Otherwise anyone who knew
// someone's email could overwrite their reminder.
const crypto = require("crypto");
const { getStore } = require("@netlify/blobs");
const allowedOrigins = require("./_allowed-origins");

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function cleanDish(v) {
  return typeof v === "string" ? v.trim().slice(0, 120) : "";
}

// The vegetables a person approved for a day (a short list of plain names). Anything else is dropped.
function cleanVegList(v) {
  if (!Array.isArray(v)) return [];
  const seen = new Set(), out = [];
  for (const x of v) {
    if (typeof x !== "string") continue;
    const t = x.replace(/[^\p{L}\p{N} \-()]/gu, "").trim().slice(0, 30);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase()); out.push(t);
    if (out.length >= 12) break;
  }
  return out;
}

// Pure so it can be unit tested without Netlify. Returns a clean record or
// null if the input isn't acceptable.
function buildPlanRecord(body) {
  const rem = body && body.reminder;
  if (!rem || rem.on !== true || !TIME_RE.test(rem.time || "")) return null;
  if (!Array.isArray(body.days)) return null;
  const days = [];
  for (const d of body.days.slice(0, 14)) {
    if (!d || !DATE_RE.test(d.date || "")) continue;
    days.push({
      date: d.date,
      bfast: cleanDish(d.bfast),
      lunch: cleanDish(d.lunch),
      dinner: cleanDish(d.dinner),
      veg: cleanVegList(d.veg),
    });
  }
  return {
    reminder: { time: rem.time },
    days,
    updatedAt: new Date().toISOString(),
  };
}

function storeKey(email, endpoint) {
  if (email) return `email-${String(email).trim().toLowerCase()}`;
  const hash = crypto.createHash("sha256").update(endpoint).digest("hex").slice(0, 24);
  return `anon-${hash}`;
}

exports.handler = async function (event) {
  const origin = event.headers.origin || event.headers.referer || "";
  if (!allowedOrigins.some((o) => origin.startsWith(o))) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method not allowed" }) };
  }
  let body;
  try { body = JSON.parse(event.body || "{}"); }
  catch (e) { return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) }; }

  const endpoint = body.endpoint;
  if (!endpoint || typeof endpoint !== "string") {
    return { statusCode: 400, body: JSON.stringify({ error: "endpoint required" }) };
  }
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const subs = getStore({ name: "vaara-push-subscriptions", ...opts });
  const plans = getStore({ name: "vaara-push-plans", ...opts });

  const key = storeKey(body.email, endpoint);
  const sub = await subs.get(key, { type: "json" });
  if (!sub || !sub.subscription || sub.subscription.endpoint !== endpoint) {
    return { statusCode: 403, body: JSON.stringify({ error: "No matching notification subscription" }) };
  }

  if (!body.reminder || body.reminder.on !== true) {
    await plans.delete(key);
    return { statusCode: 200, body: JSON.stringify({ ok: true, reminder: "off" }) };
  }
  const record = buildPlanRecord(body);
  if (!record) {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid reminder or plan" }) };
  }
  // Keep lastSentDate so editing the plan after the morning reminder has
  // gone out doesn't cause a second reminder the same day.
  const existing = await plans.get(key, { type: "json" });
  if (existing && existing.lastSentDate) record.lastSentDate = existing.lastSentDate;
  await plans.setJSON(key, record);
  return { statusCode: 200, body: JSON.stringify({ ok: true, reminder: "on", days: record.days.length }) };
};

exports.buildPlanRecord = buildPlanRecord;
exports.cleanVegList = cleanVegList;
exports.storeKey = storeKey;
