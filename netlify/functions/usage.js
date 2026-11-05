// Read-only usage numbers for each Vaara product, counts only. No names, emails, child names or device ids ever leave here.
//   GET /.netlify/functions/usage?product=meal|calendar&hours=24&format=text|json
//   (the class page keeps its own link: /.netlify/functions/meal-rota?stats=1&hours=24&format=text)
//   POST { name, device }  -> one family-calendar tap, sent by calendar.html (never from the owner's own phone)
// meal     = the main Vaara meal planner. Read from the existing durable event log; the owner's own events are left out.
// calendar = the family calendar. Counted by a small log of its own, kept from the day this was switched on.
const { getStore } = require("@netlify/blobs");
const crypto = require("crypto");

const OWNER_EMAILS = ["pawanram0823@gmail.com"];
const MAX_LOG = 800, MAX_DEVICES = 3000;

function calStore() { return getStore({ name: "vaara-calendar-usage", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN }); }
function mealStore() { return getStore({ name: "vaara-events", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN }); }
function istDay(d) { return new Date((d || new Date()).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); }
function utcDay(ms) { return new Date(ms).toISOString().slice(0, 10); }
function pretty(name) { return String(name || "").replace(/^calendar_/, "").replace(/_/g, " "); }
function reply(code, obj) { return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) }; }
function text(body) { return { statusCode: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body }; }

// -> [{ t, name, who }], oldest first. "who" is a private label for one person or phone; the real id is only used to tell people apart.
async function readCalendar(since) {
  const st = calStore(), out = [];
  for (let i = 0; i <= 2; i++) {
    const d = await st.get(istDay(new Date(Date.now() - i * 86400000)), { type: "json" });
    for (const e of (d && d.log) || []) if (e.t >= since) out.push({ t: e.t, name: e.n, who: e.d || "" });
  }
  return out.sort((a, b) => a.t - b.t);
}
async function readMeal(since) {
  const st = mealStore(), out = [];
  for (let ms = since; ms <= Date.now() + 86400000; ms += 86400000) {
    const evs = (await st.get("events-" + utcDay(ms), { type: "json" })) || [];
    for (const e of evs) {
      const t = Date.parse(e.ts); if (!(t >= since && t <= Date.now() + 60000)) continue;
      const email = String(e.email || "").trim().toLowerCase();
      if ((email && OWNER_EMAILS.includes(email)) || e.ownerDevice === true || e.ownerDevice === "true") continue; // never the owner
      out.push({ t, name: String(e.event || "unknown"), who: email ? crypto.createHash("sha256").update(email).digest("hex").slice(0, 10) : "" });
    }
  }
  const seen = new Set(); // days overlap at the edges
  return out.filter(e => { const k = e.t + "|" + e.name + "|" + e.who; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.t - b.t);
}

function shape(events) {
  const label = {}; let n = 0;
  const timeline = events.map(e => {
    const k = e.who || "";
    if (k && !label[k]) label[k] = "Person " + (++n);
    return { at: new Date(e.t).toISOString(), action: e.name, what: pretty(e.name), who: k ? label[k] : "Unknown visitor" };
  });
  const actions = {}, people = {};
  for (const e of events) { actions[e.name] = (actions[e.name] || 0) + 1; if (e.who) (people[e.name] = people[e.name] || new Set()).add(e.who); }
  const peopleWhoDid = {}; for (const k of Object.keys(people)) peopleWhoDid[k] = people[k].size;
  return { actions, peopleWhoDid, timeline };
}
function render(product, hours, s) {
  const fmt = t => new Date(t).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
  const name = product === "meal" ? "meal planner" : "family calendar";
  const out = ["Vaara " + name + ", last " + hours + " hours (India time): " + s.timeline.length + (s.timeline.length === 1 ? " event" : " events")];
  const keys = Object.keys(s.actions).sort((a, b) => s.actions[b] - s.actions[a]);
  if (keys.length) out.push("", "Totals (events, and how many different people when known):");
  for (const k of keys) out.push("  " + pretty(k) + ": " + s.actions[k] + (s.peopleWhoDid[k] ? " (" + s.peopleWhoDid[k] + (s.peopleWhoDid[k] === 1 ? " person" : " people") + ")" : ""));
  if (s.timeline.length) out.push("", "In order:");
  for (const e of s.timeline) out.push("  " + fmt(e.at) + "  " + e.who + "  " + e.what);
  out.push("", product === "calendar" ? "Counted from the day this was switched on. Taps from your own owner phone are never counted." : "The owner's own events are left out. Names and emails are never shown.");
  return out.join("\n") + "\n";
}

exports.handler = async function (event) {
  try {
    if (event.httpMethod === "POST") {
      const origin = (event.headers && (event.headers.origin || event.headers.referer)) || "";
      if (!require("./_allowed-origins").some(o => origin.startsWith(o))) return reply(403, { error: "Forbidden" });
      let b = {}; try { b = JSON.parse(event.body || "{}"); } catch (e) {}
      const name = String(b.name || "");
      if (!/^calendar_[a-z0-9_]{1,40}$/.test(name)) return reply(200, { ok: true }); // unknown names are ignored
      const dev = String(b.device || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);
      const st = calStore(), key = istDay();
      const day = (await st.get(key, { type: "json" })) || { log: [], devices: [] };
      if (dev && !day.devices.includes(dev) && day.devices.length < MAX_DEVICES) day.devices.push(dev);
      if (day.log.length < MAX_LOG) day.log.push({ t: Date.now(), n: name, d: dev.slice(0, 8) });
      await st.setJSON(key, day);
      return reply(200, { ok: true });
    }
    if (event.httpMethod !== "GET") return reply(405, { error: "Method not allowed" });
    const q = event.queryStringParameters || {};
    const product = q.product === "calendar" ? "calendar" : q.product === "meal" ? "meal" : "";
    if (!product) return reply(400, { error: "product must be meal or calendar", classPage: "/.netlify/functions/meal-rota?stats=1&hours=24&format=text" });
    const hours = Math.min(48, Math.max(1, parseInt(q.hours, 10) || 24));
    const events = product === "meal" ? await readMeal(Date.now() - hours * 3600000) : await readCalendar(Date.now() - hours * 3600000);
    const s = shape(events);
    if (q.format === "text") return text(render(product, hours, s));
    return reply(200, { product, hours, timezone: "Asia/Kolkata", actions: s.actions, peopleWhoDid: s.peopleWhoDid, events: s.timeline });
  } catch (e) {
    return reply(500, { error: "usage_unavailable" });
  }
};
exports._shape = shape;
