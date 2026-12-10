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
const reminders = require("./parent-reminders.js"); // settingOf / leadPhrase: the one place a person's setting is read

// closeAt: from this moment the event's carpool is closed and its record deleted.
// date: the event day. Each parent who posted from a phone with notifications on gets one push about their ride at
// their own reminder setting (days before and time, from the class page's reminder card; 8:30 PM the day before when
// they never set one), sent by the first hourly meal-rota-sync run in the REMIND_FOR window after that time.
const EVENTS = { "kriyo-2026": { closeAt: Date.parse("2026-12-13T00:00:00+05:30"), date: "2026-12-12", title: "Kriyothsava", when: "Sat 12 Dec, 9:00 AM at The Sambhrama, Anjanapura", page: "/parentplanner?carpool=1" } };
const REMIND_FOR = 3 * 60 * 60 * 1000;
const MAX_ENTRIES = 200, MAX_LINKS = 1000;
const ROLES = ["give", "need"], TRIPS = ["both", "there", "back"];
// When a parent leaves for the event ("" = not sure yet). The way back is the school's 4:15 PM pickup.
const LEAVES = ["", "07:30", "07:45", "08:00", "08:15", "08:30"];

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
// wa: the parent ticked "parents can message me on WhatsApp". The number itself is never in what the page gets: the
// Message button goes through this function (?wa=<id>), which sends the phone on to WhatsApp.
const pub = e => ({ id: e.id, role: e.role, name: e.name, area: e.area, seats: e.seats, trip: e.trip, leave: e.leave || "", wa: !!e.wa });
// A browser push subscription, kept only so the evening-before reminder can reach this phone. Never sent back out.
function pushOf(p) {
  if (!p || typeof p !== "object" || typeof p.endpoint !== "string" || !/^https:\/\//.test(p.endpoint) || p.endpoint.length > 600) return null;
  const k = p.keys || {};
  if (typeof k.p256dh !== "string" || typeof k.auth !== "string" || k.p256dh.length > 200 || k.auth.length > 100) return null;
  return { endpoint: p.endpoint, keys: { p256dh: k.p256dh, auth: k.auth } };
}
const TRIP_WORDS = { both: "there and back", there: "to the event", back: "back home" };
// The first WhatsApp message, typed in for the parent who taps Message.
function waText(e, ev) {
  const t = (EVENTS[ev] && EVENTS[ev].title) || "the school event";
  return e.role === "give"
    ? "Hi " + e.name + ", I saw your " + t + " carpool post on the class page (" + e.area + ", " + TRIP_WORDS[e.trip] + "). Do you still have a seat?"
    : "Hi " + e.name + ", I saw on the class page that you need a ride to " + t + " (" + e.area + ", " + TRIP_WORDS[e.trip] + "). I may be able to help.";
}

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
  // remind: this post saved the phone's notifications, so the evening-before reminder will reach it.
  const out = { open: true, entries: rec.entries.map(pub), me: me ? Object.assign(pub(me), { remind: !!me.push }) : null, links: {} };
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

// The evening before: one push to each post that saved this phone's notifications. Called by the hourly
// meal-rota-sync run. send is a test seam; by default it uses web-push with the site's VAPID keys.
// The same anon key parent-reminder-save.js and push-subscribe.js use for this phone's subscription.
const keyOfPush = p => "anon-" + crypto.createHash("sha256").update(p.endpoint).digest("hex").slice(0, 24);
const ist = ms => new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ") + " IST";
async function settingFor(push) {
  let record = null;
  try {
    const prefs = getStore({ name: "vaara-parent-reminders", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
    record = await prefs.get(keyOfPush(push), { type: "json" });
  } catch (e) { /* no record: the default */ }
  return reminders.settingOf(record);
}
async function rideReminder(t, send) {
  const at = t || now(), out = { sent: 0, failed: 0 };
  for (const ev of Object.keys(EVENTS)) {
    const E = EVENTS[ev];
    if (!E.date || at >= E.closeAt) continue;
    const s = store(), rec = await load(s, ev);
    const waiting = rec.entries.filter(e => e.push && !e.reminded);
    if (!waiting.length) continue;
    // Who is due now, each by their own setting: the event date minus their days before, at their time.
    const due = [];
    for (const e of waiting) {
      const st = await settingFor(e.push);
      const sendAt = Date.parse(E.date + "T" + st.time + ":00+05:30") - st.leadDays * 86400000;
      if (at >= sendAt && at < sendAt + REMIND_FOR) due.push({ e, st, sendAt });
    }
    if (!due.length) continue;
    if (!send) {
      if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) { console.log("carpool reminder: VAPID keys missing"); return out; }
      const webpush = require("web-push");
      webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com", process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
      send = (sub, payload) => webpush.sendNotification(sub, payload);
    }
    const done = [];
    for (const { e, st, sendAt } of due) {
      const body = (e.role === "give" ? "You offered " + e.seats + (e.seats === 1 ? " seat" : " seats") : "You asked for a ride") + " (" + TRIP_WORDS[e.trip] + "). Check who's riding with you and message them tonight.";
      // "tomorrow" / "in N days" comes from the same setting that timed the send.
      try {
        await send(e.push, JSON.stringify({ title: E.title + " " + reminders.leadPhrase(st.leadDays) + ", " + E.when, body, url: E.page }));
        out.sent++;
        console.log("Reminder sent: " + JSON.stringify({ event: E.title + " carpool", eventDate: E.date, setting: st.leadDays + " day(s) before at " + st.time + " (" + st.source + ")", computedSendTime: ist(sendAt), actualSendTime: ist(Date.now()), subscription: keyOfPush(e.push) }));
      } catch (err) { out.failed++; console.log("carpool reminder failed: " + (err && err.statusCode)); }
      done.push(e.id); // marked either way: one try per post, never a second buzz
    }
    await change(s, ev, r => { r.entries.forEach(e => { if (done.includes(e.id)) e.reminded = at; }); return null; }, r => r.entries.every(e => !done.includes(e.id) || e.reminded));
  }
  return out;
}

exports.handler = async function (event) {
  try {
    const s = store();
    const q = event.queryStringParameters || {};
    const body = event.httpMethod === "POST" ? (() => { try { return JSON.parse(event.body || "{}"); } catch (e) { return {}; } })() : {};
    const ev = String((event.httpMethod === "POST" ? body.ev : q.ev) || "");
    if (!EVENTS[ev]) return reply(400, { error: "bad_event" });
    if (now() >= EVENTS[ev].closeAt) { await purge(); return reply(200, { open: false }); }

    if (event.httpMethod === "GET" && q.wa) {
      // Message on WhatsApp: only for a post whose parent said parents may message them. Rate limited, so the
      // numbers cannot be collected in bulk.
      if (await overLimit(event, "carpool-wa", 30, 10 * 60 * 1000)) return TOO_MANY;
      const e = (await load(s, ev)).entries.find(x => x.id === String(q.wa));
      if (!e || !e.wa) return { statusCode: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: "This parent's post was removed, or they asked not to be messaged. Go back to the carpool.\n" };
      return { statusCode: 302, headers: { Location: "https://wa.me/" + e.phone + "?text=" + encodeURIComponent(waText(e, ev)), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }, body: "" };
    }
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
      const name = clean(body.name, 30), area = clean(body.area, 40), seats = parseInt(body.seats, 10);
      const leave = LEAVES.includes(body.leave) ? body.leave : "", wa = body.wa === true, push = pushOf(body.push);
      if (!role || !trip || !name || area.length < 2 || !(seats >= 1 && seats <= 6)) return reply(400, { error: "missing" });
      // A change to a post may leave the number blank: the number already saved is kept.
      let phone = phoneOf(body.phone);
      if (!phone && !String(body.phone || "").trim() && body.id && body.tok) { const was = meOf(await load(s, ev), body.id, body.tok); if (was) phone = was.phone; }
      if (!phone) return reply(400, { error: "phone" });
      // A phone that already posted edits its post (same id, same secret); otherwise a new post and a new secret.
      let id = String(body.id || ""), tok = String(body.tok || ""), fresh = false;
      const res = await change(s, ev, rec => {
        const mine = meOf(rec, id, tok);
        const e = { id: mine ? mine.id : null, role, name, area, seats, trip, leave, wa, phone, th: null, at: now() };
        if (push) e.push = push;
        if (mine) {
          e.th = mine.th;
          if (!push && mine.push) e.push = mine.push;
          if (mine.reminded) e.reminded = mine.reminded;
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
exports.rideReminder = rideReminder;
exports._LEAVES = LEAVES;
exports._phoneOf = phoneOf;
exports._EVENTS = EVENTS;
