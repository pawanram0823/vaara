// Family calendar: one shared link for two parents. The school's dates and each
// parent's busy times live together, so "who goes to the PTM" is answered once,
// where both can see it. No accounts: a long random id in the link is the only
// key, the same trust model as the guest board and a WhatsApp group. Anyone
// holding the link can read and change the calendar, and the page says so.
//
// Stores only what the family types or uploads. The school's own file is read
// and thrown away by calendar-parse; only the dated entries are saved here.
//
// GET  /.netlify/functions/family-calendar?id=...
// POST { action: "create", names: {p1, p2}, child? }                  -> { id }
// POST { action: "addEvents", id, events: [...] }                     -> calendar + { added, skipped }
// POST { action: "updateEvent", id, eventId, patch: {...} }           -> calendar
// POST { action: "deleteEvent", id, eventId }                         -> calendar
// POST { action: "clearSchool", id }                                  -> calendar (parent entries stay)
// POST { action: "setNames", id, names: {p1, p2}, child? }            -> calendar
// POST { action: "deleteCalendar", id }                               -> { deleted: true }
const { getStore } = require("@netlify/blobs");
const cal = require("../../calendar-core.js");
const allowedOrigins = require("./_allowed-origins");

const ID_RE = /^[a-z0-9]{12}$/;
const MAX_EVENTS = 400;
const PATCHABLE = ["title", "date", "endDate", "start", "end", "needsParent", "assignee", "note"];

function genId() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789"; // no look-alike characters
  const bytes = require("crypto").randomBytes(12);
  let s = "";
  for (let i = 0; i < 12; i++) s += chars[bytes[i] % chars.length];
  return s;
}
function clean(v, max) { return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max); }
function cleanNames(n) {
  n = n && typeof n === "object" ? n : {};
  return { p1: clean(n.p1, 30) || "Parent 1", p2: clean(n.p2, 30) || "Parent 2" };
}
function reply(code, obj) {
  return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) };
}
function store() {
  return getStore({ name: "vaara-family-calendars", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
}

exports.handler = async function (event) {
  const h = event.headers || {};
  const origin = h.origin || h.Origin || h.referer || h.Referer || "";
  const localOk = /^http:\/\/localhost(:\d+)?(\/|$)/.test(origin);
  if (!localOk && !allowedOrigins.some(o => origin.startsWith(o))) return reply(403, { error: "Forbidden" });

  try {
    const s = store();

    if (event.httpMethod === "GET") {
      const id = (event.queryStringParameters || {}).id || "";
      if (!ID_RE.test(id)) return reply(400, { error: "Invalid calendar link" });
      const doc = await s.get(id, { type: "json" });
      if (!doc) return reply(404, { error: "Calendar not found" });
      return reply(200, doc);
    }
    if (event.httpMethod !== "POST") return reply(405, { error: "Method not allowed" });

    let body;
    try { body = JSON.parse(event.body || "{}"); } catch (e) { return reply(400, { error: "Invalid JSON" }); }

    if (body.action === "create") {
      const doc = { names: cleanNames(body.names), child: clean(body.child, 30), events: [], createdAt: Date.now(), updatedAt: Date.now() };
      for (let tries = 0; tries < 6; tries++) {
        const id = genId();
        if ((await s.get(id)) === null) {
          doc.id = id;
          await s.setJSON(id, doc);
          return reply(200, { id });
        }
      }
      return reply(500, { error: "Could not create the calendar, try again" });
    }

    const id = String(body.id || "");
    if (!ID_RE.test(id)) return reply(400, { error: "Invalid calendar link" });
    const doc = await s.get(id, { type: "json" });
    if (!doc) return reply(404, { error: "Calendar not found" });
    if (!Array.isArray(doc.events)) doc.events = [];
    const save = async (extra) => { doc.updatedAt = Date.now(); await s.setJSON(id, doc); return reply(200, { ...doc, ...(extra || {}) }); };

    switch (body.action) {
      case "addEvents": {
        if (!Array.isArray(body.events)) return reply(400, { error: "No entries sent" });
        const r = cal.mergeEvents(doc.events, body.events.slice(0, 300), MAX_EVENTS);
        doc.events = r.events;
        return save({ added: r.added, skipped: r.skipped });
      }
      case "updateEvent": {
        const i = doc.events.findIndex(e => e.id === body.eventId);
        if (i < 0) return reply(404, { error: "Entry not found" });
        const patch = body.patch && typeof body.patch === "object" ? body.patch : {};
        const merged = { ...doc.events[i] };
        for (const k of PATCHABLE) if (k in patch) merged[k] = patch[k];
        if (patch.endDate === null || patch.endDate === "") delete merged.endDate;
        const e = cal.sanitizeEvent(merged);
        if (!e) return reply(400, { error: "That entry is not valid" });
        e.id = doc.events[i].id;
        doc.events[i] = e;
        return save();
      }
      case "deleteEvent": {
        const before = doc.events.length;
        doc.events = doc.events.filter(e => e.id !== body.eventId);
        if (doc.events.length === before) return reply(404, { error: "Entry not found" });
        return save();
      }
      case "clearSchool": {
        doc.events = doc.events.filter(e => e.kind !== "school");
        return save();
      }
      case "setNames": {
        doc.names = cleanNames(body.names);
        if ("child" in body) doc.child = clean(body.child, 30);
        return save();
      }
      case "deleteCalendar": {
        await s.delete(id);
        return reply(200, { deleted: true });
      }
      default:
        return reply(400, { error: "Unknown action" });
    }
  } catch (e) {
    return reply(500, { error: "Something went wrong" });
  }
};
