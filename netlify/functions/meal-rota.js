// Communal meal rota -- one shared schedule for a Children's House, on a single
// link the class passes around (same trust model as their WhatsApp group: the
// random id in the link is the only key). It replaces "open the school excel,
// then message the group to swap": everyone sees the same rota here, laid out
// like a calendar, and a swap happens on the page.
//
// The schedule is public to anyone holding the link, by design -- the school
// already shares the same sheet with every parent. No accounts.
//
// Swap model (the one the class chose): a direct trade between two days that
// BOTH parents agree to. A parent proposes "I take your day, you take mine";
// it sits pending and the other parent is messaged; the two names only trade
// once that parent taps Accept. Nobody's day changes without their yes.
//
// GET  /.netlify/functions/meal-rota?id=...                                     -> rota
// POST { action: "create", school?, days: [{date, child, weekday?, meals?}] }   -> { id }
// POST { action: "proposeSwap", id, fromDate, toDate, byChild }                 -> rota
// POST { action: "acceptSwap", id, pid, byChild }                               -> rota
// POST { action: "declineSwap", id, pid, byChild }                              -> rota
// POST { action: "claim", id, child, key }                                       -> { ok } or 403 claimed
//
// Who may change a child's days: the first phone to pick a child holds that child's family key (a random
// secret kept on the phone; only its hash is stored here). Every change made for a child must carry that
// key, so typing another family's name is not enough. A second phone in the same family gets the key from
// the first phone's "Link another phone" message. Pawan's owner key (env ROTA_OWNER_KEY) can do anything,
// unlink a family, update the schedule from the sheet, and read the counts. Without that env var set, the
// owner-only parts are closed to everyone.
const crypto = require("crypto");
const { getStore } = require("@netlify/blobs");
const { overLimit, TOO_MANY } = require("./_rate-limit.js");

const SEED = require("./_meal-seed.js");
const { readReminderCounts } = require("./_reminder-stats.js");
const EVENT_SEED = require("./_school-events-seed.js"); // the school's annual calendar PDF, parents-only items
const { fixSchoolDates } = require("./_school-date-fixes.js"); // dates the school changed after its sheets were written
const SEED_ID = "kvhgc967";
// Class pages whose name is spelled the way the school spells it, whatever was typed at setup.
const CLASS_NAMES = { "4y97jjqg": "Paarijatha" };        // the default class schedule the parent page opens
const MAX_DAYS = 400;             // a rota rarely runs past a school year
const MAX_NAME = 60;
const MAX_SCHOOL = 80;
const MAX_PROPOSALS = 200;
const MAX_GROCERIES = 500;
const MAX_MENU = 600;
const ID_RE = /^[a-z0-9]{4,32}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function genId(n) {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789"; // no ambiguous chars
  let s = "";
  for (let i = 0; i < (n || 8); i++) s += chars[crypto.randomInt(chars.length)]; // the id in a class link is its only key, so it must not be guessable
  return s;
}

// ---- owner and family keys ----
function safeEqual(a, b) {
  const x = Buffer.from(String(a == null ? "" : a)), y = Buffer.from(String(b == null ? "" : b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function isOwner(event, body) {
  const want = process.env.ROTA_OWNER_KEY || "";
  if (want.length < 16) return false; // not set up: nobody is the owner
  const h = (event && event.headers) || {}, q = (event && event.queryStringParameters) || {};
  const got = h["x-owner-key"] || h["X-Owner-Key"] || (body && body.ownerKey) || q.key || "";
  return safeEqual(got, want);
}
// A read-only key for the counts, the tap timeline and the sync log (for Instinct and other stats tools). It is made
// from the owner key, so there is nothing else to set up, and it can never change anything. Owner phones are never counted.
function statsKey() {
  const want = process.env.ROTA_OWNER_KEY || "";
  return want.length < 16 ? "" : "st-" + crypto.createHmac("sha256", want).update("class-page-stats-read-only").digest("hex").slice(0, 32);
}
function canReadStats(event) {
  if (isOwner(event, null)) return true;
  const k = statsKey(); if (!k) return false;
  const h = (event && event.headers) || {}, q = (event && event.queryStringParameters) || {};
  return safeEqual(h["x-stats-key"] || q.key || "", k);
}
const FAMILY_KEY_RE = /^[a-f0-9]{32,64}$/;
function famHash(k) { return crypto.createHash("sha256").update(String(k)).digest("hex"); }
// null when this phone may act for the child, else an error code. The first key ever used for a child claims it.
function familyCheck(rota, child, key, owner) {
  if (owner) return null;
  const k = clean(child, MAX_NAME).toLowerCase();
  if (!k || !FAMILY_KEY_RE.test(String(key || ""))) return "not_your_family";
  if (!rota.families || typeof rota.families !== "object") rota.families = {};
  const h = famHash(key);
  if (!rota.families[k]) { rota.families[k] = h; return null; }
  return safeEqual(rota.families[k], h) ? null : "not_your_family";
}
function childrenOf(rota) {
  const out = new Set();
  (rota.days || []).forEach(d => [d.child, d.original, d.prev].forEach(n => { if (n) out.add(clean(n, MAX_NAME).toLowerCase()); }));
  return out;
}
// What leaves the server: never the family key hashes.
function pub(rota, owner) {
  const out = Object.assign({}, rota);
  delete out.families;
  if (Array.isArray(rota.events)) out.events = fixSchoolDates(rota.events);
  if (owner) out.linkedFamilies = Object.keys(rota.families || {}).sort();
  return out;
}
function clean(s, max) { return String(s == null ? "" : s).trim().slice(0, max); }
// What a family served, pasted from their WhatsApp post. The "[26/11, 10:26] +91 ...:" header and any
// phone number are removed so no number is ever stored or shown on the class page.
function cleanMenu(t) {
  let s = String(t == null ? "" : t).replace(/\r/g, "");
  s = s.split("\n").map(l => l.replace(/^\s*\[\d{1,2}\/\d{1,2}(?:\/\d{2,4})?,?\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]m)?\]\s*[^:]{0,40}:\s*/i, "")).join("\n");
  s = s.replace(/\+?\d{0,3}[\s-]?\d{5}[\s-]?\d{5}/g, "").replace(/[<>]/g, "");
  s = s.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return s.slice(0, MAX_MENU);
}
function sameName(a, b) { return clean(a, MAX_NAME).toLowerCase() === clean(b, MAX_NAME).toLowerCase(); }
function validDate(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d.getTime()) && s === d.toISOString().slice(0, 10);
}

function store() {
  return getStore({ name: "vaara-meal-rotas", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
}

// ---- usage counts: anonymous, per day, no names ----
// The page sends a random id that lives only in that phone's browser. Only the NUMBER of different ids and of each
// kind of action is kept, plus the short text of any error. No child names, no rota ids, no message text.
const EVENT_NAMES = new Set(["open", "picked_child", "plan_open", "menus_shown", "menu_chosen", "sent_to_cook", "grocery_whatsapp", "order_bigbasket", "order_instamart", "standup_sheet", "standup_wa", "event_reminder", "calendar_add", "notice_open", "event_open", "day_open", "swap_start", "swap_pick", "swap_asked", "swap_accepted", "child_added", "day_swapped", "worksheet", "tell_pawan", "tap", "a2hs_add", "tell_school", "other_class", "menu_saved", "reminders_on", "notify_enabled", "notify_denied_failed", "privacy_open", "family_link", "family_locked", "ask_help_post", "sorted_post", "kriyothsava_card", "kriyothsava_flow", "kriyothsava_flyer", "kriyothsava_signups", "kriyothsava_invite_share", "kriyothsava_drum_signup", "kriyothsava_workshop_signup", "kriyothsava_workshop_vaara", "kriyothsava_callout_tap", "carpool_open", "carpool_post", "carpool_connect", "carpool_match", "carpool_whatsapp", "carpool_remove", "carpool_popup_shown", "carpool_popup_tap", "carpool_popup_later", "carpool_strip_tap", "carpool_nudge_shown", "carpool_nudge_tap", "carpool_offer_submitted", "carpool_request_submitted", "carpool_contact_tapped", "carpool_share_tapped", "grocery_whatsapp_details", "grocery_copy", "coming_up_open", "feedback_open", "error"]);
const cleanTapText = t => String(t || "").replace(/[^\p{L}\p{N} .,:()'?!&-]/gu, "").slice(0, 90);
const MAX_DEVICES_PER_DAY = 3000, MAX_ERRORS_PER_DAY = 40, MAX_LOG_PER_DAY = 600;
function istDay(d) { return new Date((d || new Date()).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); }
function statsStore() {
  return getStore({ name: "vaara-meal-rota-stats", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
}
// One request can carry a few events from the same tap (body.events, at most 5). Two phones writing the same day at the
// same moment would lose one write (the store has no conditional writes), so each write is read back and redone, up to
// 3 times, until its events are there.
async function recordEvent(body) {
  const list = (Array.isArray(body.events) && body.events.length ? body.events.slice(0, 5) : [body])
    .map(e => ({ name: String((e && e.name) || ""), text: e && e.text })).filter(e => EVENT_NAMES.has(e.name));
  if (!list.length) return;
  const dev = String(body.device || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);
  const dtype = ["mobile", "tablet", "desktop"].includes(body.dtype) ? body.dtype : "";
  const st = statsStore(), key = istDay(), now = Date.now();
  const ids = list.map(() => crypto.randomBytes(4).toString("hex"));
  for (let attempt = 0; attempt < 3; attempt++) {
    const day = (await st.get(key, { type: "json" })) || { devices: [], counts: {}, deviceCounts: {}, devType: {}, errors: [] };
    day.log = day.log || [];
    if (day.log.some(e => e.r === ids[0])) return; // an earlier attempt did land
    if (dev && !day.devices.includes(dev) && day.devices.length < MAX_DEVICES_PER_DAY) day.devices.push(dev);
    if (dev && dtype) { day.devType = day.devType || {}; day.devType[dev] = dtype; }
    day.byDevice = day.byDevice || {};
    let logged = false;
    list.forEach((e, i) => {
      const name = e.name;
      day.counts[name] = (day.counts[name] || 0) + 1;
      // a short timeline (time, what, which phone) so "what did they tap in the last 12 hours" has an answer. The phone is a random token, nothing personal.
      // x: what the tap or open was about, in the page's own words (where on the page, which day or event). Never a name.
      if (day.log.length < MAX_LOG_PER_DAY) { const x = name === "error" ? "" : cleanTapText(e.text); day.log.push({ t: now + i, n: name, d: dev.slice(0, 8), y: dtype || undefined, x: x || undefined, r: ids[i] }); logged = true; }
      // how many different phones did each thing
      if (dev) { const l = day.byDevice[name] = day.byDevice[name] || []; if (!l.includes(dev) && l.length < MAX_DEVICES_PER_DAY) l.push(dev); }
      if (name === "error" && day.errors.length < MAX_ERRORS_PER_DAY) day.errors.push({ at: new Date().toISOString(), text: String(e.text || "").replace(/[^\p{L}\p{N} .,'-]/gu, "").slice(0, 120) });
    });
    await st.setJSON(key, day);
    if (!logged) return; // the day's timeline is full: nothing to check
    const back = await st.get(key, { type: "json" });
    if (back && (back.log || []).some(e => e.r === ids[0])) return;
  }
}
// Feedback typed into the class page's feedback form. It is saved with the day's counts, so it sits in the same stats
// feed as the taps, with who sent it: the class, the child picked on that phone (if any) and a short device tag such as
// "iPhone Safari #a1b2" (the # part is the start of the phone's random counting code, never a number or a name).
// The words and the child only show in the keyed JSON, the keyed feedback text and the stats page. The plain-text
// day counts and the tap timeline (which the weekly GitHub issue copies, and that repository is public) only say
// that feedback came in, from which class.
const MAX_FEEDBACK_PER_DAY = 200, MAX_FEEDBACK_CHARS = 1000;
function cleanLine(t, n) { return String(t || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n); }
function cleanMessage(t) { return String(t || "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_FEEDBACK_CHARS); }
function feedbackClass(body) {
  const id = String(body.id || "");
  if (id === SEED_ID) return "Brahmakamala";
  if (CLASS_NAMES[id]) return CLASS_NAMES[id];
  return cleanLine(body.cls, 40).replace(/[^\p{L}\p{N} .'-]/gu, "") || "Unknown class";
}
// "ok" when saved, else why not: "empty" (nothing typed).
async function recordFeedback(body, ownerTest) {
  const msg = cleanMessage(body.message);
  if (msg.replace(/\s/g, "").length < 2) return "empty";
  const dev = String(body.device || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);
  const dtype = ["mobile", "tablet", "desktop"].includes(body.dtype) ? body.dtype : "";
  const entry = {
    at: new Date().toISOString(),
    cls: feedbackClass(body),
    child: cleanLine(body.child, 80).replace(/[^\p{L}\p{N} .,'&-]/gu, "") || "",
    tag: cleanLine(body.tag, 40).replace(/[^A-Za-z0-9 #.-]/g, "") || "",
    msg,
    d: dev.slice(0, 8) || undefined,
    test: ownerTest ? true : undefined,
    r: crypto.randomBytes(4).toString("hex"),
  };
  const st = statsStore(), key = istDay(), now = Date.now();
  for (let attempt = 0; attempt < 3; attempt++) {
    const day = (await st.get(key, { type: "json" })) || { devices: [], counts: {}, deviceCounts: {}, devType: {}, errors: [] };
    day.feedback = day.feedback || [];
    if (day.feedback.some(f => f.r === entry.r)) return "ok";
    if (day.feedback.length >= MAX_FEEDBACK_PER_DAY) return "ok"; // a flood: keep the first 200 of the day
    day.feedback.push(entry);
    if (!ownerTest) { // your own test messages are kept (marked as a test) but never counted
      day.log = day.log || []; day.byDevice = day.byDevice || {};
      day.counts.feedback = (day.counts.feedback || 0) + 1;
      if (dev && !day.devices.includes(dev) && day.devices.length < MAX_DEVICES_PER_DAY) day.devices.push(dev);
      if (dev && dtype) { day.devType = day.devType || {}; day.devType[dev] = dtype; }
      if (day.log.length < MAX_LOG_PER_DAY) day.log.push({ t: now, n: "feedback", d: dev.slice(0, 8), y: dtype || undefined, x: entry.cls, r: entry.r });
      if (dev) { const l = day.byDevice.feedback = day.byDevice.feedback || []; if (!l.includes(dev)) l.push(dev); }
    }
    await st.setJSON(key, day);
    const back = await st.get(key, { type: "json" });
    if (back && (back.feedback || []).some(f => f.r === entry.r)) return "ok";
  }
  return "ok";
}
// Every feedback message of the last N days, newest first.
async function readFeedback(days) {
  const st = statsStore(), out = [];
  for (let i = 0; i < days; i++) {
    const d = await st.get(istDay(new Date(Date.now() - i * 86400000)), { type: "json" });
    for (const f of (d && d.feedback) || []) out.push({ at: f.at, cls: f.cls, child: f.child || "", tag: f.tag || "", message: f.msg, test: !!f.test });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
function feedbackText(days, list) {
  const fmt = t => new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
  const out = ["Feedback from the class pages, last " + days + (days === 1 ? " day" : " days") + " (India time): " + list.length + (list.length === 1 ? " message" : " messages"), ""];
  list.forEach(f => {
    out.push(fmt(f.at) + "  " + [f.cls, f.child ? "child: " + f.child : "no child picked", f.tag].filter(Boolean).join(", ") + (f.test ? "  (test from your own phone)" : ""));
    f.message.split("\n").forEach(l => out.push("  " + l));
    out.push("");
  });
  out.push(asOf());
  return out.join("\n") + "\n";
}
async function readStats(days) {
  const st = statsStore(), out = [];
  for (let i = 0; i < days; i++) {
    const key = istDay(new Date(Date.now() - i * 86400000));
    const d = await st.get(key, { type: "json" });
    const by = (d && d.byDevice) || {};
    const people = {}; for (const k of Object.keys(by)) people[k] = by[k].length;
    const dt = (d && d.devType) || {};
    const mix = { phone: 0, laptop: 0, tablet: 0, unknown: 0 };
    ((d && d.devices) || []).forEach(function (dev) { const t = dt[dev]; if (t === "mobile") mix.phone++; else if (t === "desktop") mix.laptop++; else if (t === "tablet") mix.tablet++; else mix.unknown++; });
    out.push({ day: key, reminders: await readReminderCounts(key), people: d ? d.devices.length : 0, deviceMix: mix, actions: d ? d.counts : {}, peopleWhoDid: people, errors: d ? d.errors : [] });
  }
  return out;
}

// What happened in the last N hours, in order, one line per tap, with which phone did it (Phone 1, Phone 2, ...).
async function readRecent(hours) {
  const st = statsStore(), since = Date.now() - hours * 3600000, ev = [];
  for (let i = 0; i <= Math.ceil(hours / 24); i++) {
    const d = await st.get(istDay(new Date(Date.now() - i * 86400000)), { type: "json" });
    for (const e of (d && d.log) || []) if (e.t >= since) ev.push(e);
  }
  ev.sort((a, b) => a.t - b.t);
  const seen = {}, nByType = { Phone: 0, Laptop: 0, Tablet: 0, Device: 0 }, label = Object.fromEntries(STAT_LINES);
  return ev.map(e => {
    const k = e.d || "unknown";
    if (!seen[k]) { const base = e.y === "mobile" ? "Phone" : e.y === "desktop" ? "Laptop" : e.y === "tablet" ? "Tablet" : "Device"; seen[k] = base + " " + (++nByType[base]); }
    return { at: new Date(e.t).toISOString(), action: e.n, what: whatText(e, label), detail: e.x || "", phone: seen[k] };
  }).map(withVisits());
}
// One line in plain words. A tap reads "tapped "Swap this day" in Your day"; anything else is its stats line, then what it was about.
function whatText(e, label) {
  if (e.n === "tap") {
    const x = e.x || "something", i = x.indexOf(": ");
    const w = i > 0 ? x.slice(i + 2) : x, where = i > 0 ? " in " + x.slice(0, i) : "", oc = /^(opened|closed) (.*)$/.exec(w);
    return oc ? oc[1] + " \"" + oc[2] + "\"" + where : "tapped \"" + w + "\"" + where;
  }
  let x = e.x || "";
  const lab = label[e.n] || e.n, i = x.indexOf(": "), area = i > 0 ? x.slice(0, i) : x;
  const head = area.split(",")[0].trim();
  if (head && lab.toLowerCase().includes(head.toLowerCase())) { // "on Your day (Your day: Tue 8 Dec)" reads "on Your day (Tue 8 Dec)"
    const rest = area.slice(head.length).replace(/^,\s*/, ""), more = i > 0 ? x.slice(i + 2) : "";
    x = rest && more ? rest + ": " + more : rest || more;
  }
  return lab + (x ? " (" + x + ")" : "");
}
// A visit is one phone's taps from opening the page until it opens again or goes quiet for 30 minutes.
function withVisits() {
  const last = {}; let n = 0;
  return e => {
    const t = Date.parse(e.at), l = last[e.phone];
    if (!l || e.action === "open" || t - l.t > 30 * 60000) last[e.phone] = { t, v: ++n }; else l.t = t;
    e.visit = last[e.phone].v; return e;
  };
}
function recentText(hours, ev) {
  const fmt = (t, o) => new Date(t).toLocaleString("en-GB", Object.assign({ hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }, o || {}));
  const phones = new Set(ev.map(e => e.phone)), visits = [];
  ev.forEach(e => { let v = visits.find(x => x.id === e.visit); if (!v) visits.push(v = { id: e.visit, phone: e.phone, at: e.at, lines: [], how: "" }); if (e.action === "open" && e.detail) v.how = e.detail; v.lines.push(fmt(e.at) + "  " + e.what.replace(/ \((?:[^()]*)\)$/, m => e.action === "open" ? "" : m)); });
  const out = ["Last " + hours + " hours (India time): " + ev.length + (ev.length === 1 ? " tap" : " taps") + " from " + phones.size + (phones.size === 1 ? " device" : " devices") + " in " + visits.length + (visits.length === 1 ? " visit" : " visits"), ""];
  visits.forEach(v => { out.push(v.phone + ", " + fmt(v.at, { weekday: "short" }) + (v.how ? " (" + v.how + ")" : "")); v.lines.forEach(l => out.push("  " + l)); out.push(""); });
  out.push("Counted from when this timeline was switched on. Taps from your own owner phone are never counted.", asOf());
  return out.join("\n") + "\n";
}

// Build the stored day list from whatever the client parsed out of the sheet.
// Dates must be real and unique; the first entry for a date wins.
function cleanDays(raw) {
  const out = [];
  const seen = new Set();
  for (const d of Array.isArray(raw) ? raw : []) {
    const date = clean(d && d.date, 10);
    const child = clean(d && d.child, MAX_NAME);
    if (!validDate(date) || !child || seen.has(date)) continue;
    seen.add(date);
    const meals = Number(d && d.meals);
    out.push({
      date,
      child,
      original: child,                                   // who the sheet first assigned
      weekday: clean(d && d.weekday, 12),
      groceries: clean(d && d.groceries, MAX_GROCERIES),    // what that family brings, as the school sheet lists it
      meals: Number.isFinite(meals) && meals > 0 && meals <= 200 ? Math.round(meals) : null,
      swapped: false,
    });
    if (out.length >= MAX_DAYS) break;
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

// School events (holidays, stand-ups, meetings, half-days, outings) shown on the same calendar.
// Display-only: no swaps, just clear labels. The client parses them from the school's events sheet.
const EVENT_TYPES = ["standup", "holiday", "halfday", "meeting", "outing", "event"];
const MAX_EVENTS = 600;
function cleanEvents(raw) {
  const out = [];
  const seen = new Set();
  for (const e of Array.isArray(raw) ? raw : []) {
    const date = clean(e && e.date, 10);
    const title = clean(e && e.title, 80);
    if (!validDate(date) || !title) continue;
    const key = date + "|" + title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const type = EVENT_TYPES.indexOf(clean(e && e.type, 12)) >= 0 ? clean(e.type, 12) : "event";
    const ev = { date, title, type, half: !!(e && e.half) };
    if (e && e.tentative) ev.tentative = true;   // the school marks the date as subject to change
    if (e && e.seed) ev.seed = true;             // came from the school's annual calendar, replaced when that is updated
    out.push(ev);
    if (out.length >= MAX_EVENTS) break;
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

// The default class schedule also carries the school's annual calendar. A date and type the live events
// sheet already lists is left alone (the sheet wins); everything else from the calendar is added.
// Earlier sheet reads typed community days, photo days, gatherings and school reopening as outings. Correct those
// when the annual calendar is merged, so a stored copy never sits next to the corrected one.
const NOT_OUTINGS = /community|photo|gathering|reopen|kriyothsava/i, REAL_OUTING = /outing|picnic|outdoor|day out/i;
function fixOutingType(e) {
  // The school sheet words 19 Dec as "Kriyothsava / Family Photo"; Kriyothsava is on 12 Dec, so 19 Dec is just the photo.
  if (e && e.date === "2026-12-19" && /^\s*kriyothsava\s*\/\s*family photo\s*$/i.test(e.title || "")) e = Object.assign({}, e, { title: "Family Photo" });
  return e && e.type === "outing" && NOT_OUTINGS.test(e.title || "") && !REAL_OUTING.test(e.title || "") ? Object.assign({}, e, { type: "event" }) : e;
}
// The school's monthly sheet lists some ordinary days as "Regular working day". That is not news for a parent, so it is not kept.
const ROUTINE_DAY = /^\s*(regular|normal)\s+(working|school)\s+day\s*$/i;
function withSeedEvents(events) {
  // Copies of the annual calendar merged earlier are dropped first, so a corrected calendar replaces them.
  // (The first version marked uncertain dates in the title instead of a flag, so those are dropped too.)
  const list = (Array.isArray(events) ? events : []).filter(e => !e.seed && !/\(subject to change\)/i.test(e.title || "") && !ROUTINE_DAY.test(e.title || "")).map(fixOutingType);
  const have = new Set(list.map(e => e.date + "|" + e.type));
  return cleanEvents(list.concat(EVENT_SEED.events.filter(e => !have.has(e.date + "|" + e.type))));
}

// A day is locked while it sits in a pending proposal, so one day is never in two trades at once.
// The school sheet decides who has a day. Apply a fresh read of it to a stored rota:
// new dates are added, lists and meal counts follow the sheet, and from today on a day whose family
// changed in the sheet changes here too. A day two families swapped is left alone, and so are past days.
// If a changed day had a pending swap request, that request is dropped (it named the old family).
function istToday() { return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); }
function reconcileDays(rota, fresh) {
  const today = istToday();
  let added = 0, changed = 0;
  const changes = [];                                            // who moved: [{ date, from, to }]
  for (const f of fresh) {
    const have = rota.days.find(d => d.date === f.date);
    if (!have) { if (rota.days.length < MAX_DAYS) { rota.days.push(f); added++; } continue; }
    if (f.date >= today && !have.swapped && !sameName(have.child, f.child)) {
      const oldChild = have.child;
      have.child = f.child; have.original = f.child; have.weekday = f.weekday || have.weekday;
      have.groceries = f.groceries || ""; have.meals = f.meals || have.meals || null;
      delete have.menu; delete have.menuAt;                   // a menu belongs to the family that served it
      rota.proposals = rota.proposals.filter(p => p.aDate !== f.date && p.bDate !== f.date);
      changes.push({ date: f.date, from: oldChild, to: f.child });
      changed++; continue;
    }
    if (f.groceries && f.groceries !== have.groceries) have.groceries = f.groceries;
    if (!have.meals && f.meals) have.meals = f.meals;
  }
  rota.days.sort((a, b) => a.date.localeCompare(b.date));
  return { added, changed, changes };
}
function inProposal(rota, date) {
  return (rota.proposals || []).some(p => p.aDate === date || p.bDate === date);
}

// Plain-English version of the counts, for a person to read on a phone. One line per thing, phones not clicks.
const STAT_LINES = [
  ["open", "opened the page"], ["picked_child", "tapped their child's name"], ["plan_open", "opened Plan my meal"],
  ["menus_shown", "were shown menus"], ["menu_chosen", "picked a menu"], ["sent_to_cook", "sent a menu to their cook"],
  ["grocery_whatsapp", "tapped Send grocery list on WhatsApp, on Your day"], ["grocery_whatsapp_details", "tapped Send grocery list on WhatsApp, in Day details"], ["grocery_copy", "copied a grocery list"], ["coming_up_open", "opened an item in Coming up for you"], ["order_bigbasket", "tapped BigBasket"], ["order_instamart", "tapped Instamart"],["swap_start", "started a swap"], ["swap_pick", "picked a family to swap with"], ["swap_asked", "asked for a swap"], ["swap_accepted", "accepted a swap"], ["child_added", "added a child to their page"], ["day_swapped", "confirmed a day swap"], ["a2hs_add", "tapped Add to home screen"],
  ["worksheet", "opened a worksheet"], ["tell_pawan", "tapped Message Pawan on WhatsApp"], ["feedback_open", "opened the feedback form"], ["feedback", "sent feedback from the form"],
  ["event_open", "opened a school event's details"], ["day_open", "opened a meal day's details"],
  ["tap", "tapped something else on the page"], ["standup_sheet", "tapped a school sheet link"], ["standup_wa", "sent a stand-up or observation reminder to WhatsApp"], ["event_reminder", "sent a school event reminder to WhatsApp"], ["calendar_add", "tapped Add to calendar"], ["notice_open", "opened the traffic map for a day"],
  ["kriyothsava_card", "opened the Kriyothsava event"], ["kriyothsava_flow", "opened the Kriyothsava event flow"], ["kriyothsava_flyer", "tapped See flyer for Kriyothsava"], ["kriyothsava_signups", "opened the Kriyothsava sign-ups"], ["kriyothsava_invite_share", "shared the Kriyothsava invite on WhatsApp"], ["kriyothsava_drum_signup", "tapped Sign up for the Drum Circle"], ["kriyothsava_workshop_signup", "tapped Sign up for a Kriyothsava workshop"], ["kriyothsava_workshop_vaara", "signed up for a Kriyothsava workshop on the class page"], ["kriyothsava_callout_tap", "tapped Workshop sign-ups and timings on the Kriyothsava callout"],
  ["carpool_open", "opened the Kriyothsava carpool"], ["carpool_post", "posted in the carpool"], ["carpool_connect", "tapped Connect in the carpool"], ["carpool_match", "got a carpool match (both connected)"], ["carpool_whatsapp", "opened WhatsApp with a carpool match"], ["carpool_remove", "removed their carpool post"], ["carpool_popup_shown", "saw the carpool pop out"], ["carpool_popup_tap", "tapped give or need a ride on the carpool pop out"], ["carpool_popup_later", "closed the carpool pop out"], ["carpool_strip_tap", "tapped the carpool strip on the main page"], ["carpool_nudge_shown", "saw a carpool connect pop out"], ["carpool_nudge_tap", "opened the carpool from a connect pop out"],
  ["carpool_offer_submitted", "posted a carpool offer (seats)"], ["carpool_request_submitted", "posted a carpool request (need a ride)"], ["carpool_contact_tapped", "tapped Message or Chat on WhatsApp in the carpool"], ["carpool_share_tapped", "tapped Share to class group in the carpool"],
  ["reminders_on", "turned on reminders"], ["tell_school", "tapped Tell the school about a swap"], ["other_class", "opened the other class from a class page"], ["menu_saved", "saved what they served"], ["privacy_open", "opened the privacy promise"], ["family_link", "sent a Link another phone message"], ["family_locked", "found their child set up on another phone"], ["ask_help_post", "posted a swap ask to the class group"], ["sorted_post", "posted Sorted to the class group"],
  ["notify_enabled", "allowed notifications and were saved"], ["notify_denied_failed", "were blocked or failed when turning on notifications"],
];
function syncText(st) {
  if (!st) return "The school sheet watcher has not run yet.\n" + asOf() + "\n";
  const fmt = t => new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
  const out = ["School sheet watcher (Brahmakamala and Paarijatha)", "Last checked: " + (st.lastRun ? fmt(st.lastRun) : "never") + ". Result: " + (st.lastResult || "unknown")];
  if (st.held) out.push("HELD, NOT APPLIED: " + st.held.count + " changes at once looked wrong (" + fmt(st.held.at) + "). Check the sheet, then tap Update on the organiser view.");
  const log = Array.isArray(st.log) ? st.log : [];
  out.push(log.length ? "Changes made to who has a day (newest first):" : "No changes made yet.");
  for (const c of log.slice().reverse().slice(0, 30)) out.push(fmt(c.at) + "  " + (c.cls ? c.cls + "  " : "") + c.date + "  " + c.from + " -> " + c.to);
  out.push("Switch it off any time: set MEAL_ROTA_SYNC_KILL_SWITCH=1 in Netlify.", asOf());
  return out.join("\n") + "\n";
}
function asOf() { return "Checked " + new Date().toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }) + " India time. If this time is old, you are looking at a saved copy."; }
function statsText(days) {
  const out = [];
  days.forEach((d, i) => {
    const when = new Date(d.day + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    out.push((i === 0 ? "Today, " : "") + when + " (India time)");
    out.push(d.people === 1 ? "1 device opened it" : d.people + " devices opened it");
    if (d.deviceMix) {
      const m = d.deviceMix, parts = [];
      if (m.phone) parts.push(m.phone + (m.phone === 1 ? " phone" : " phones"));
      if (m.laptop) parts.push(m.laptop + (m.laptop === 1 ? " laptop" : " laptops"));
      if (m.tablet) parts.push(m.tablet + (m.tablet === 1 ? " tablet" : " tablets"));
      if (m.unknown) parts.push(m.unknown + " not yet identified");
      if (parts.length) out.push("Of those: " + parts.join(", "));
    }
    for (const [k, label] of STAT_LINES) {
      if (k === "open" || k.indexOf("notify_") === 0) continue;
      const n = (d.peopleWhoDid || {})[k] || 0;
      if (n) out.push(n + (n === 1 ? " phone " : " phones ") + label);
    }
    const ac = d.actions || {};
    if (ac.carpool_open || ac.carpool_offer_submitted || ac.carpool_request_submitted || ac.carpool_contact_tapped || ac.carpool_share_tapped)
      out.push("Carpool totals: " + (ac.carpool_offer_submitted || 0) + " offers, " + (ac.carpool_request_submitted || 0) + " requests, " + (ac.carpool_contact_tapped || 0) + " WhatsApp taps, " + (ac.carpool_share_tapped || 0) + " shares to class group, " + (ac.carpool_open || 0) + " opens");
    const pw = d.peopleWhoDid || {}, rm = d.reminders || {};
    out.push("Notifications " + (i === 0 ? "today" : "that day") + ": " + (pw.notify_enabled || 0) + " turned on, " + (pw.notify_denied_failed || 0) + " blocked or failed, " + (rm.sent || 0) + " reminders sent, " + (rm.failed || 0) + " reminders failed");
    if (rm.failed && rm.lastError) out.push("Last reminder problem: " + rm.lastError);
    const bad = (d.errors || []).length;
    out.push(bad ? bad + (bad === 1 ? " problem" : " problems") + " hit: " + d.errors.map(e => e.text).join("; ") : "No problems hit");
    out.push("");
  });
  out.push(asOf());
  return out.join("\n").trim() + "\n";
}

function reply(code, obj) {
  return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) };
}

exports.handler = async function (event) {
  try {
    const s = store();

    if (event.httpMethod === "GET") {
      const q = event.queryStringParameters || {};
      if ((q.sync || q.stats) && !canReadStats(event)) return { statusCode: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: "Owner only.\n" };
      if (q.sync) { // what the sheet watcher did: last run, and every change it made to who has a day
        let st = null;
        try { st = await getStore({ name: "vaara-meal-rota-sync", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN }).get("state", { type: "json" }); } catch (e) { /* none yet */ }
        return { statusCode: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: syncText(st) };
      }
      if (q.stats) { // counts only, safe to read: how many phones, how many of each action, error texts
        if (q.feedback) { // the feedback messages themselves, newest first (keyed like the rest of the stats)
          const n = Math.min(30, Math.max(1, parseInt(q.days, 10) || 14)), list = await readFeedback(n);
          if (q.format === "text") return { statusCode: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: feedbackText(n, list) };
          return reply(200, { timezone: "Asia/Kolkata", generatedAt: new Date().toISOString(), days: n, feedback: list });
        }
        if (q.hours) {
          const h = Math.min(48, Math.max(1, parseInt(q.hours, 10) || 12)), ev = await readRecent(h);
          if (q.format === "text") return { statusCode: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: recentText(h, ev) };
          return reply(200, { timezone: "Asia/Kolkata", generatedAt: new Date().toISOString(), hours: h, events: ev });
        }
        const n = Math.min(14, Math.max(1, parseInt(q.days, 10) || 1));
        const days = await readStats(n);
        if (q.format === "text") return { statusCode: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: statsText(days) };
        return reply(200, { timezone: "Asia/Kolkata", generatedAt: new Date().toISOString(), days, recent: await readRecent(24), feedback: await readFeedback(n) }); // recent = every tap in the last 24 hours, oldest first
      }
      const id = q.id || "";
      if (!ID_RE.test(id)) return reply(400, { error: "bad_id" });
      const rota = await s.get(id, { type: "json" });
      if (!rota) return reply(404, { error: "not_found" });
      if (!Array.isArray(rota.proposals)) rota.proposals = []; // older rotas
      if (!Array.isArray(rota.events)) rota.events = [];
      // The default class schedule follows the school's bundled sheet export once per version, so nobody
      // has to tap Update. Same rules as an update: the sheet decides who has a day, swaps are kept.
      if (id === SEED_ID && rota.seeded !== SEED.version && Array.isArray(rota.days)) {
        try {
          reconcileDays(rota, cleanDays(SEED.days));
          rota.seeded = SEED.version;
          await s.setJSON(id, rota);
        } catch (e) { /* the page still opens without the update */ }
      }
      if (id === SEED_ID && rota.eventsSeeded !== EVENT_SEED.version) {
        try {
          rota.events = withSeedEvents(rota.events);
          rota.eventsSeeded = EVENT_SEED.version;
          await s.setJSON(id, rota);
        } catch (e) { /* the page still opens without the calendar */ }
      }
      if (CLASS_NAMES[id]) rota.school = CLASS_NAMES[id];
      return reply(200, pub(rota, isOwner(event, null)));
    }

    if (event.httpMethod !== "POST") return reply(405, { error: "method" });

    let body;
    try { body = JSON.parse(event.body || "{}"); } catch (e) { return reply(400, { error: "bad_json" }); }
    const owner = isOwner(event, body);
    // Per-phone-connection limits: generous for a real parent, a wall for a script hammering the page.
    if (!owner) {
      const lim = body.action === "event" ? ["rota-ev", 300, 600000] : body.action === "feedback" ? ["rota-fb", 10, 3600000] : body.action === "create" ? ["rota-new", 5, 3600000] : ["rota-w", 60, 600000];
      if (await overLimit(event, lim[0], lim[1], lim[2])) return TOO_MANY;
    }

    if (body.action === "event") {
      try { await recordEvent(body); } catch (e) { /* counting must never break the page */ }
      return reply(200, { ok: true });
    }

    if (body.action === "feedback") { // the page only says "sent" on ok: true, so a failed save never looks sent
      let res;
      try { res = await recordFeedback(body, owner || body.test === true); } catch (e) { return reply(500, { error: "not_saved" }); }
      return res === "ok" ? reply(200, { ok: true }) : reply(400, { error: res });
    }

    if (body.action === "create") {
      const days = cleanDays(body.days);
      if (!days.length) return reply(400, { error: "no_days" });
      const rota = { school: clean(body.school, MAX_SCHOOL), days, events: cleanEvents(body.events), proposals: [], createdAt: Date.now() };
      let id = genId(), made = false;
      for (let i = 0; i < 6 && !made; i++) {
        if ((await s.get(id)) === null) { await s.setJSON(id, rota); made = true; } else { id = genId(); }
      }
      if (!made) return reply(500, { error: "try_again" });
      return reply(200, { id });
    }

    const id = String(body.id || "");
    if (!ID_RE.test(id)) return reply(400, { error: "bad_id" });
    const rota = await s.get(id, { type: "json" });
    if (!rota || !Array.isArray(rota.days)) return reply(404, { error: "not_found" });
    if (!Array.isArray(rota.proposals)) rota.proposals = [];
    const dayOf = (date) => rota.days.find(d => d.date === date);
    const fam = (child) => familyCheck(rota, child, body.key, owner);

    // A phone says "this child is mine". The first phone claims the child; a phone with the same key is fine.
    if (body.action === "claim") {
      const child = clean(body.child, MAX_NAME);
      if (!childrenOf(rota).has(child.toLowerCase())) return reply(404, { error: "no_such_child" });
      const before = JSON.stringify(rota.families || {});
      const bad = familyCheck(rota, child, body.key, false);
      if (bad) return reply(403, { error: "claimed" });
      if (JSON.stringify(rota.families) !== before) await s.setJSON(id, rota);
      return reply(200, { ok: true });
    }

    // Owner only: forget a family's key, so the next phone to pick that child claims it.
    if (body.action === "unlinkFamily") {
      if (!owner) return reply(403, { error: "owner_only" });
      const child = clean(body.child, MAX_NAME).toLowerCase();
      if (rota.families) delete rota.families[child];
      await s.setJSON(id, rota);
      return reply(200, pub(rota, true));
    }

    // Update from the school sheets: the sheet decides who has each day (see reconcileDays), so a change
    // the school makes shows up here. Swapped days and past days are left alone; events are replaced.
    if (body.action === "refresh") {
      if (!owner) return reply(403, { error: "owner_only" }); // rewriting the whole schedule is Pawan's alone
      reconcileDays(rota, cleanDays(body.days));
      if (Array.isArray(body.events)) rota.events = id === SEED_ID ? withSeedEvents(cleanEvents(body.events)) : cleanEvents(body.events);
      await s.setJSON(id, rota);
      return reply(200, pub(rota, owner));
    }

    // The family whose day it is can add or replace what they served; an empty menu clears it.
    if (body.action === "setMenu") {
      const date = clean(body.date, 10), byChild = clean(body.byChild, MAX_NAME);
      if (!validDate(date)) return reply(400, { error: "bad_date" });
      const d = dayOf(date);
      if (!d) return reply(404, { error: "no_such_day" });
      if (!sameName(d.child, byChild)) return reply(403, { error: "not_your_day" });
      if (fam(d.child)) return reply(403, { error: "not_your_family" });
      const menu = cleanMenu(body.menu);
      if (menu) { d.menu = menu; d.menuAt = Date.now(); } else { delete d.menu; delete d.menuAt; }
      await s.setJSON(id, rota);
      return reply(200, pub(rota, owner));
    }

    // Propose a trade: I (byChild, who must hold fromDate) offer to swap my day with another day.
    if (body.action === "proposeSwap") {
      const fromDate = clean(body.fromDate, 10), toDate = clean(body.toDate, 10);
      const byChild = clean(body.byChild, MAX_NAME);
      if (!validDate(fromDate) || !validDate(toDate)) return reply(400, { error: "bad_date" });
      if (fromDate === toDate) return reply(400, { error: "same_day" });
      if (!byChild) return reply(400, { error: "no_who" });
      const a = dayOf(fromDate), b = dayOf(toDate);
      if (!a || !b) return reply(404, { error: "no_such_day" });
      if (!sameName(a.child, byChild)) return reply(403, { error: "not_your_day" }); // you can only offer your own day
      if (fam(a.child)) return reply(403, { error: "not_your_family" });
      if (sameName(a.child, b.child)) return reply(400, { error: "same_person" });
      if (inProposal(rota, fromDate) || inProposal(rota, toDate)) return reply(409, { error: "already_pending" });
      if (rota.proposals.length >= MAX_PROPOSALS) return reply(409, { error: "too_many" });
      rota.proposals.push({ pid: genId(6), aDate: fromDate, aChild: a.child, bDate: toDate, bChild: b.child, at: Date.now() });
      await s.setJSON(id, rota);
      return reply(200, pub(rota, owner));
    }

    // Accept a trade: only the person whose day is being asked for (bChild) can accept.
    if (body.action === "acceptSwap") {
      const pid = clean(body.pid, 16), byChild = clean(body.byChild, MAX_NAME);
      const p = rota.proposals.find(x => x.pid === pid);
      if (!p) return reply(409, { error: "no_such_proposal" }); // cancelled or already handled
      if (!sameName(p.bChild, byChild)) return reply(403, { error: "not_yours_to_accept" });
      if (fam(p.bChild)) return reply(403, { error: "not_your_family" });
      const a = dayOf(p.aDate), b = dayOf(p.bDate);
      if (!a || !b) { rota.proposals = rota.proposals.filter(x => x.pid !== pid); await s.setJSON(id, rota); return reply(409, { error: "no_such_day" }); }
      // trade the two names; remember who had each before and that it was swapped
      a.prev = a.child; b.prev = b.child;
      const tmp = a.child; a.child = b.child; b.child = tmp;
      a.swapped = true; b.swapped = true;
      rota.proposals = rota.proposals.filter(x => x.pid !== pid);
      await s.setJSON(id, rota);
      return reply(200, pub(rota, owner));
    }

    // Record a swap the two families already agreed outside Vaara (WhatsApp, in person). One parent can do it,
    // there is no Accept step, so the caller must say both sides agreed. It is logged so it can be undone for a day.
    if (body.action === "recordSwap") {
      const fromDate = clean(body.fromDate, 10), toDate = clean(body.toDate, 10);
      const byChild = clean(body.byChild, MAX_NAME);
      if (body.agreed !== true) return reply(400, { error: "not_agreed" });
      if (!validDate(fromDate) || !validDate(toDate)) return reply(400, { error: "bad_date" });
      if (fromDate === toDate) return reply(400, { error: "same_day" });
      if (!byChild) return reply(400, { error: "no_who" });
      const today = istToday();
      if (fromDate < today || toDate < today) return reply(400, { error: "past_day" });
      const a = dayOf(fromDate), b = dayOf(toDate);
      if (!a || !b) return reply(404, { error: "no_such_day" });
      if (!sameName(a.child, byChild)) return reply(403, { error: "not_your_day" });
      if (fam(a.child)) return reply(403, { error: "not_your_family" });
      if (sameName(a.child, b.child)) return reply(400, { error: "same_person" });
      if (inProposal(rota, fromDate) || inProposal(rota, toDate)) return reply(409, { error: "already_pending" });
      if (!Array.isArray(rota.swapLog)) rota.swapLog = [];
      const entry = { sid: genId(6), aDate: fromDate, aChild: a.child, bDate: toDate, bChild: b.child, at: Date.now() };
      a.prev = a.child; b.prev = b.child;
      const tmp = a.child; a.child = b.child; b.child = tmp;
      a.swapped = true; b.swapped = true;
      rota.swapLog.push(entry);
      rota.swapLog = rota.swapLog.slice(-40);
      await s.setJSON(id, rota);
      return reply(200, pub(rota, owner));
    }

    // Undo a recorded swap within a day, by either family in it, while both days still hold the swapped names.
    if (body.action === "undoSwap") {
      const sid = clean(body.sid, 16), byChild = clean(body.byChild, MAX_NAME);
      const log = Array.isArray(rota.swapLog) ? rota.swapLog : [];
      const e = log.find(x => x.sid === sid);
      if (!e) return reply(409, { error: "no_such_swap" });
      if (!sameName(e.aChild, byChild) && !sameName(e.bChild, byChild)) return reply(403, { error: "not_in_this_swap" });
      if (fam(byChild)) return reply(403, { error: "not_your_family" });
      if (Date.now() - e.at > 24 * 3600 * 1000) return reply(409, { error: "too_late" });
      const a = dayOf(e.aDate), b = dayOf(e.bDate);
      if (!a || !b || !sameName(a.child, e.bChild) || !sameName(b.child, e.aChild)) return reply(409, { error: "changed_since" });
      a.child = e.aChild; b.child = e.bChild;
      delete a.swapped; delete a.prev; delete b.swapped; delete b.prev;
      rota.swapLog = log.filter(x => x.sid !== sid);
      await s.setJSON(id, rota);
      return reply(200, pub(rota, owner));
    }

    // Decline or cancel: either party in the trade can clear it.
    if (body.action === "declineSwap") {
      const pid = clean(body.pid, 16), byChild = clean(body.byChild, MAX_NAME);
      const p = rota.proposals.find(x => x.pid === pid);
      if (!p) return reply(200, pub(rota, owner)); // already gone; nothing to do
      if (!sameName(p.aChild, byChild) && !sameName(p.bChild, byChild)) return reply(403, { error: "not_in_this_swap" });
      if (fam(byChild)) return reply(403, { error: "not_your_family" });
      rota.proposals = rota.proposals.filter(x => x.pid !== pid);
      await s.setJSON(id, rota);
      return reply(200, pub(rota, owner));
    }

    return reply(400, { error: "bad_action" });
  } catch (e) {
    return reply(500, { error: "server" });
  }
};

// test seams
exports._cleanDays = cleanDays;
exports._reconcileDays = reconcileDays;
exports._istToday = istToday;
exports._cleanEvents = cleanEvents;
exports._validDate = validDate;
exports._statsKey = statsKey;
exports._istDay = istDay;
exports._feedbackClass = feedbackClass;
