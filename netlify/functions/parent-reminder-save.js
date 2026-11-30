// Stores one parent's reminder preferences for the parent planner:
// which of their children, what time of day, and how many days ahead they
// want to be nudged about school dates. Read by parent-reminders.js (the
// scheduled engine). Keyed by the same anon-<endpointHash> key that
// push-subscribe.js uses, so the engine can find this parent's actual push
// subscription from the same key.
//
// The push subscription itself is still stored separately by push-subscribe.js
// (so the manual broadcast in send-push.js keeps reaching this device too).
// This endpoint only stores the reminder settings.
//
//   POST { subscription, children: [names], time: "HH:MM", leadDays: N, rotaId }
//   POST { subscription, off: true }   -> stop reminders for this device
const { getStore } = require("@netlify/blobs");
const crypto = require("crypto");

function keyFor(endpoint) {
  const h = crypto.createHash("sha256").update(endpoint).digest("hex").slice(0, 24);
  return "anon-" + h;
}
function clean(s, max) { return String(s == null ? "" : s).trim().slice(0, max); }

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
  const sub = body.subscription;
  if (!sub || !sub.endpoint) {
    return { statusCode: 400, body: "Missing subscription" };
  }
  const key = keyFor(sub.endpoint);
  const store = getStore({
    name: "vaara-parent-reminders",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });

  // Turning reminders off: drop the settings record. The push subscription is
  // left in place (the parent may still want the occasional manual broadcast),
  // and can be fully removed by the browser unsubscribing.
  if (body.off === true) {
    await store.delete(key);
    return { statusCode: 200, body: JSON.stringify({ ok: true, off: true }) };
  }

  let time = clean(body.time, 5);
  if (!/^\d{2}:\d{2}$/.test(time)) time = "19:00";
  let leadDays = parseInt(body.leadDays, 10);
  if (!(leadDays >= 0 && leadDays <= 7)) leadDays = 2;
  const children = Array.isArray(body.children)
    ? body.children.map((c) => clean(c, 60)).filter(Boolean).slice(0, 10)
    : [];
  const rotaId = clean(body.rotaId, 32) || "kvhgc967";
  // What to be reminded about: "all" (every school date that matters to this child) or "essentials" (meal day and
  // no-school days). Swap requests always come. A phone that never chose keeps "all".
  const scope = body.scope === "essentials" ? "essentials" : "all";

  // Keep any already-sent bookkeeping so a settings change doesn't re-fire
  // reminders the parent has already received today.
  const existing = (await store.get(key, { type: "json" })) || {};
  // One phone can follow children in more than one class. Keep every class the
  // phone has set up (rotaId -> children); time and lead days are per phone.
  const classes = {};
  if (existing.classes && typeof existing.classes === "object") {
    for (const id of Object.keys(existing.classes)) classes[id] = existing.classes[id];
  } else if (existing.rotaId && Array.isArray(existing.children) && existing.children.length) {
    classes[existing.rotaId] = existing.children;
  }
  if (children.length) classes[rotaId] = children; else delete classes[rotaId];
  if (!Object.keys(classes).length) {
    await store.delete(key);
    return { statusCode: 200, body: JSON.stringify({ ok: true, off: true }) };
  }
  await store.setJSON(key, {
    key,
    children,
    time,
    leadDays,
    scope,
    rotaId,
    classes,
    sent: existing.sent || {},
    updatedAt: new Date().toISOString(),
  });
  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
