"use strict";
// Carpool for one school event at a time (now: Kriyothsava, Sat 12 Dec 2026). Parents post "I can give a ride" or
// "I need a ride" with a first name, an area (never an address), seats or riders, and which way. Phone numbers never
// leave the server until two parents have each tapped Connect on the other; only then does each see the other's
// number, to open a WhatsApp chat. No child names are asked for.
//
// Light on purpose (Netlify credits): one small record per event, read and written only when a parent opens the
// event or taps something. No schedule of its own: the hourly meal-rota-sync run calls purge() so everything is
// deleted after the event even if nobody opens the page again.
//
// Each phone gets a random secret when it posts; the server keeps only its hash. Changes and the matched numbers
// need that secret, so knowing a post's id is not enough to act for that parent or see anyone's number.
const crypto = require("crypto");
const { getStore } = require("@netlify/blobs");
const { overLimit, TOO_MANY } = require("./_rate-limit.js");

// closeAt: from this moment the event's carpool is closed and its record deleted.
const EVENTS = { "kriyo-2026": { closeAt: Date.parse("2026-12-13T00:00:00+05:30") } };
const MAX_ENTRIES = 200, MAX_LINKS = 1000;
const ROLES = ["give", "need"], TRIPS = ["both", "there", "back"];

function store() { return getStore({ name: "vaara-carpool", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN }); }
function reply(code, obj) { return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) }; }
const hash = t => crypto.createHash("sha256").update(String(t || "")).digest("hex");
const newId = () => crypto.randomBytes(6).toString("hex");
const now = () => Date.now();

function clean(s, max) { return String(s || "").replace(/[^\p{L}\p{N} .,'()&/-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max); }
// A WhatsApp number: 10 Indian digits get 91 in front; a number with its country code is kept as it is.
function phoneOf(s) {
  const d = String(s || "").replace(/\D/g, "");
  if (/^[6-9]\d{9}$/.test(d)) return "91" + d;
  if (/^0[6-9]\d{9}$/.test(d)) return "91" + d.slice(1);
  if (/^91[6-9]\d{9}$/.test(d)) return d;
  if (/^[1-9]\d{10,14}$/.test(d) && String(s).trim().charAt(0) === "+") return d;
  return "";
}
const pub = e => ({ id: e.id, role: e.role, name: e.name, area: e.area, seats: e.seats, trip: e.trip });

async function load(s, ev) {
  const r = await s.get(ev, { type: "json" });
  return r && Array.isArray(r.entries) ? Object.assign({ links: [] }, r) : { entries: [], links: [] };
}
// One record per event, so two parents writing in the same instant could overwrite each other. Write, read back,
// and redo the change if it is missing (up to three times).
async function change(s, ev, fn, check) {
  for (let i = 0; i < 3; i++) {
    const rec = await load(s, ev);
    const out = fn(rec);
    if (out && out.error) return out;
    await s.setJSON(ev, rec);
    const back = await load(s, ev);
    if (check(back)) return out || {};
  }
  return { error: "busy" };
}
function meOf(rec, id, tok) {
  const e = rec.entries.find(x => x.id === String(id || ""));
  return e && tok && e.th === hash(tok) ? e : null;
}
// What one phone sees: everyone's posts without numbers, its own post, and for each other post whether it asked,
// was asked, or both (then, and only then, with that parent's number).
function view(rec, me) {
  const out = { open: true, entries: rec.entries.map(pub), me: me ? pub(me) : null, links: {} };
  if (me) {
    rec.entries.forEach(o => {
      if (o.id === me.id) return;
      const asked = rec.links.some(l => l.a === me.id && l.b === o.id), asking = rec.links.some(l => l.a === o.id && l.b === me.id);
      if (asked && asking) out.links[o.id] = { state: "matched", phone: o.phone };
      else if (asked) out.links[o.id] = { state: "asked" };
      else if (asking) out.links[o.id] = { state: "asking" };
    });
  }
  return out;
}

async function purge(t) {
  const s = store(), at = t || now();
  for (const ev of Object.keys(EVENTS)) if (at >= EVENTS[ev].closeAt) { try { await s.delete(ev); } catch (e) { /* nothing stored */ } }
}

exports.handler = async function (event) {
  try {
    const s = store();
    const q = event.queryStringParameters || {};
    const body = event.httpMethod === "POST" ? (() => { try { return JSON.parse(event.body || "{}"); } catch (e) { return {}; } })() : {};
    const ev = String((event.httpMethod === "POST" ? body.ev : q.ev) || "");
    if (!EVENTS[ev]) return reply(400, { error: "bad_event" });
    if (now() >= EVENTS[ev].closeAt) { await purge(); return reply(200, { open: false }); }

    if (event.httpMethod === "GET") {
      const h = event.headers || {};
      const rec = await load(s, ev);
      return reply(200, view(rec, meOf(rec, h["x-cp-id"], h["x-cp-tok"])));
    }
    if (event.httpMethod !== "POST") return reply(405, { error: "method" });
    const a = body.action;

    if (a === "post") {
      if (await overLimit(event, "carpool", 20, 10 * 60 * 1000)) return TOO_MANY;
      const role = ROLES.includes(body.role) ? body.role : null, trip = TRIPS.includes(body.trip) ? body.trip : null;
      const name = clean(body.name, 30), area = clean(body.area, 40), seats = parseInt(body.seats, 10), phone = phoneOf(body.phone);
      if (!role || !trip || !name || area.length < 2 || !(seats >= 1 && seats <= 6)) return reply(400, { error: "missing" });
      if (!phone) return reply(400, { error: "phone" });
      // A phone that already posted edits its post (same id, same secret); otherwise a new post and a new secret.
      let id = String(body.id || ""), tok = String(body.tok || ""), fresh = false;
      const res = await change(s, ev, rec => {
        const mine = meOf(rec, id, tok);
        const e = { id: mine ? mine.id : null, role, name, area, seats, trip, phone, th: null, at: now() };
        if (mine) {
          e.th = mine.th;
          // Switching between giving and needing undoes connects made in the old role.
          if (mine.role !== role) rec.links = rec.links.filter(l => l.a !== mine.id && l.b !== mine.id);
          rec.entries[rec.entries.indexOf(mine)] = e;
        } else {
          if (rec.entries.length >= MAX_ENTRIES) return { error: "full" };
          if (!fresh) { id = newId(); tok = crypto.randomBytes(18).toString("hex"); fresh = true; }
          e.id = id; e.th = hash(tok);
          rec.entries.push(e);
        }
        return null;
      }, rec => rec.entries.some(x => x.id === id && x.phone === phone && x.role === role && x.name === name));
      if (res.error) return reply(res.error === "full" ? 409 : 503, { error: res.error });
      const rec = await load(s, ev);
      return reply(200, Object.assign(view(rec, meOf(rec, id, tok)), { id, tok }));
    }

    if (a === "connect" || a === "remove") {
      let matched = false;
      const res = await change(s, ev, rec => {
        const me = meOf(rec, body.id, body.tok);
        if (!me) return { error: "not_yours" };
        if (a === "remove") {
          rec.entries = rec.entries.filter(x => x.id !== me.id);
          rec.links = rec.links.filter(l => l.a !== me.id && l.b !== me.id);
          return null;
        }
        const to = rec.entries.find(x => x.id === String(body.to || ""));
        if (!to || to.id === me.id) return { error: "gone" };
        if (to.role === me.role) return { error: "same_role" };
        if (!rec.links.some(l => l.a === me.id && l.b === to.id)) {
          if (rec.links.length >= MAX_LINKS) return { error: "full" };
          rec.links.push({ a: me.id, b: to.id, at: now() });
        }
        matched = rec.links.some(l => l.a === to.id && l.b === me.id);
        return null;
      }, rec => a === "remove" ? !rec.entries.some(x => x.id === body.id) : rec.links.some(l => l.a === body.id && l.b === body.to));
      if (res.error) return reply(res.error === "not_yours" ? 403 : res.error === "gone" ? 404 : res.error === "busy" ? 503 : 400, { error: res.error });
      const rec = await load(s, ev);
      return reply(200, Object.assign(view(rec, meOf(rec, body.id, body.tok)), { matched }));
    }
    return reply(400, { error: "bad_action" });
  } catch (e) {
    console.log("carpool failed: " + (e && e.message));
    return reply(500, { error: "server" });
  }
};
exports.purge = purge;
exports._phoneOf = phoneOf;
exports._EVENTS = EVENTS;
