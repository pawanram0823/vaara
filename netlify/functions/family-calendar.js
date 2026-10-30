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
// POST { action: "deleteEvents", id, eventIds: [...] }                -> calendar (undo of an upload)
// POST { action: "clearSchool", id }                                  -> calendar (parent entries stay)
// POST { action: "setNames", id, names: {p1, p2}, child? }            -> calendar
// POST { action: "connectFeed", id, who, url, busyOnly?, tzOffsetMin? } -> calendar + { synced }  (reads the link once, keeps it only if it works)
// POST { action: "syncFeed", id, who }                                -> calendar + { synced }
// POST { action: "disconnectFeed", id, who }                          -> calendar (the link and its entries are removed)
// POST { action: "newFeedLink", id }                                  -> calendar (a new phone calendar link; the old one stops)
// POST { action: "addPerson", id, name }                              -> calendar + { personId }  (the Home team: nanny, grandparent, anyone who helps; up to 25)
// POST { action: "updatePerson", id, personId, name?, archived? }    -> calendar  (a person is archived, never deleted, so old weeks still read right)
// POST { action: "setRule", id, title, needsParent }                  -> calendar + { changed }  (every entry with that title, and new ones added later, need someone or not)
// POST { action: "deleteCalendar", id }                               -> { deleted: true }
//
// The pasted calendar link is a secret. It is stored here and never sent back
// to any browser; replies show only the host it points to.
const { getStore } = require("@netlify/blobs");
const cal = require("../../calendar-core.js");
const allowedOrigins = require("./_allowed-origins");
const sync = require("./_calendar-sync");
const { normaliseUrl } = require("./_calendar-fetch");

const ID_RE = /^[a-z0-9]{12}$/;
const MAX_EVENTS = sync.MAX_EVENTS;
const PATCHABLE = ["title", "date", "endDate", "start", "end", "needsParent", "assignee", "note", "who", "parentOnly", "off"];

function genId() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789"; // no look-alike characters
  const bytes = require("crypto").randomBytes(12);
  let s = "";
  for (let i = 0; i < 12; i++) s += chars[bytes[i] % chars.length];
  return s;
}
function genToken() { return require("crypto").randomBytes(18).toString("base64url").slice(0, 24); }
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
      if (!doc.feedToken) { doc.feedToken = genToken(); await s.setJSON(id, doc); }
      return reply(200, sync.publicDoc(doc));
    }
    if (event.httpMethod !== "POST") return reply(405, { error: "Method not allowed" });

    let body;
    try { body = JSON.parse(event.body || "{}"); } catch (e) { return reply(400, { error: "Invalid JSON" }); }

    if (body.action === "create") {
      const doc = { names: cleanNames(body.names), child: clean(body.child, 30), events: [], people: [], feedToken: genToken(), createdAt: Date.now(), updatedAt: Date.now() };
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
    doc.people = cal.sanitizePeople(doc.people);
    if (!doc.rules || typeof doc.rules !== "object") doc.rules = {};
    const save = async (extra) => { doc.updatedAt = Date.now(); await s.setJSON(id, doc); return reply(200, { ...sync.publicDoc(doc), ...(extra || {}) }); };

    const who = body.who === "p1" || body.who === "p2" ? body.who : null;
    switch (body.action) {
      case "connectFeed": {
        if (!who) return reply(400, { error: "Choose whose calendar it is" });
        const n = normaliseUrl(body.url);
        if (n.error) return reply(400, { error: n.error });
        const tz = Number(body.tzOffsetMin);
        doc.feeds = doc.feeds || {};
        doc.feeds[who] = { url: n.url, busyOnly: body.busyOnly !== false, tzOffsetMin: Number.isFinite(tz) && Math.abs(tz) <= 840 ? Math.round(tz) : 0 };
        const r = await sync.syncFeed(doc, who, Date.now(), { force: true });
        if (!r.ok) return reply(400, { error: r.error }); // nothing is saved, so an older link, if any, stays as it was
        return save({ synced: r.count });
      }
      case "syncFeed": {
        if (!who) return reply(400, { error: "Choose whose calendar it is" });
        if (!doc.feeds || !doc.feeds[who]) return reply(404, { error: "No calendar is connected for that parent" });
        const r = await sync.syncFeed(doc, who, Date.now(), { force: false });
        if (r.tooSoon) return reply(429, { error: r.error });
        await save(); // the error and the failure count are worth keeping either way
        return r.ok ? reply(200, { ...sync.publicDoc(doc), synced: r.count }) : reply(400, { error: r.error });
      }
      case "disconnectFeed": {
        if (!who) return reply(400, { error: "Choose whose calendar it is" });
        sync.disconnect(doc, who);
        return save();
      }
      case "newFeedLink": {
        doc.feedToken = genToken();
        return save();
      }
      case "addEvents": {
        if (!Array.isArray(body.events)) return reply(400, { error: "No entries sent" });
        const r = cal.mergeEvents(doc.events, cal.applyRules(body.events.slice(0, 300), doc.rules), MAX_EVENTS, doc.people);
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
        const e = cal.sanitizeEvent(merged, doc.people);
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
      case "deleteEvents": { // undo of an upload: the ids the page was just given
        if (!Array.isArray(body.eventIds)) return reply(400, { error: "No entries sent" });
        const gone = new Set(body.eventIds.slice(0, 300).map(String));
        doc.events = doc.events.filter(e => !gone.has(e.id));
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
      case "setRule": {
        const key = cal.ruleKey(body.title);
        if (!key || typeof body.needsParent !== "boolean") return reply(400, { error: "Say which class, and whether it needs someone" });
        if (!(key in doc.rules) && Object.keys(doc.rules).length >= cal.MAX_RULES) return reply(400, { error: "That is a lot of saved classes" });
        doc.rules[key] = { needsParent: body.needsParent };
        let changed = 0;
        doc.events = doc.events.map(e => {
          if (e.kind !== "school" || cal.ruleKey(e.title) !== key || e.needsParent === body.needsParent) return e;
          changed++;
          return cal.sanitizeEvent({ ...e, needsParent: body.needsParent }, doc.people) || e;
        });
        return save({ changed });
      }
      case "addPerson": {
        const name = clean(body.name, 30);
        if (!name) return reply(400, { error: "Type a name" });
        if (doc.people.length >= cal.MAX_PEOPLE) return reply(400, { error: "That is a lot of people. Archive one you no longer need." });
        const dup = doc.people.find(p => !p.archived && p.name.toLowerCase() === name.toLowerCase());
        if (dup) return save({ personId: dup.id }); // typed twice: the same person, not two
        const personId = cal.newHelperId();
        doc.people.push({ id: personId, name });
        return save({ personId });
      }
      case "updatePerson": {
        const p = doc.people.find(x => x.id === body.personId);
        if (!p) return reply(404, { error: "Person not found" });
        if ("name" in body) { const name = clean(body.name, 30); if (!name) return reply(400, { error: "Type a name" }); p.name = name; }
        if ("archived" in body) { if (body.archived === true) p.archived = true; else delete p.archived; }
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
