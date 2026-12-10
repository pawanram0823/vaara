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
//   POST { subscription, children: [names], time: "HH:MM", leadDays: N, rotaId, v: 2 }
//        v: 2 is today's page: it sends time and leadDays only when the parent chose them, and the record keeps
//        timeSet / leadSet so the engine can tell a real choice from "never set" (which gets 8:30 PM, the day before).
//        A page saved on a phone before that sends both always; its record has no marks and the engine treats the
//        values the old page filled in by itself (7:00 PM, 2 days before) as never set.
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

  // Each person's own setting, stored with this phone's record. Nothing chosen = null, and the engine uses the
  // default (8:30 PM, the day before).
  const fresh = body.v === 2;
  let time = clean(body.time, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) time = null;
  let leadDays = body.leadDays == null || body.leadDays === "" ? NaN : parseInt(body.leadDays, 10);
  if (!(leadDays >= 0 && leadDays <= 7)) leadDays = null;
  const marks = fresh ? { timeSet: time !== null, leadSet: leadDays !== null } : {};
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
    ...marks,
    scope,
    rotaId,
    classes,
    sent: existing.sent || {},
    updatedAt: new Date().toISOString(),
  });
  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
