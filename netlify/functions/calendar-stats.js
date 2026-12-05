// Private stats for the 2027 photo calendar page (getvaara.com/2027). Counts only, never photos, names or dates.
//   POST { name, vid, n, msg, page }  -> one event, sent by calendar-2027.html (never from the owner's own phones)
//   GET  (header X-Stats-Key, or ?key=) -> the numbers for the last 24 hours and the last 7 days, read only
//   GET  ?view=public (getvaara.com/2027-stats) -> the same counts as plain text, no key needed. Counts only:
//        no device ids, no error messages, nothing about any person. Cached so reading it costs almost nothing.
// The key lives in the env var CAL_STATS_KEY. If it is not set, nobody can read anything.
// A visitor is a random id made on the phone (no name, no email); only its first 8 characters are kept.
// Time buckets are India hours. Each day is one small record, so storage stays tiny.
const { getStore } = require("@netlify/blobs");
const crypto = require("crypto");
const { overLimit, TOO_MANY } = require("./_rate-limit");

const NAMES = ["open", "start", "result", "upload_start", "photos_added", "dates_added", "preview", "generate",
  "pay_digital", "pay_print", "claimed_digital", "claimed_print", "ics", "error"];
const PRICE = { digital: 49, print: 99 };
const MAX_DEVICES_PER_HOUR = 400, MAX_ERRORS_PER_DAY = 60, DAYS_KEPT = 8;

function store() { return getStore({ name: "vaara-calendar2027-stats", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN }); }
function reply(code, obj) { return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) }; }
const IST = 5.5 * 3600 * 1000;
function istParts(ms) { const s = new Date(ms + IST).toISOString(); return { day: s.slice(0, 10), hour: s.slice(11, 13) }; }
function bucketStart(day, hour) { return Date.parse(day + "T" + hour + ":00:00+05:30"); }
function safeEqual(a, b) {
  const x = Buffer.from(String(a == null ? "" : a)), y = Buffer.from(String(b == null ? "" : b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function canRead(event) {
  const want = process.env.CAL_STATS_KEY || "";
  if (want.length < 16) return false; // not set up: nobody can read
  const h = (event && event.headers) || {}, q = (event && event.queryStringParameters) || {};
  return safeEqual(h["x-stats-key"] || h["X-Stats-Key"] || q.key || "", want);
}
// "Chrome 126 on Android". The browser family only, never the full agent string.
function browserOf(ua) {
  ua = String(ua || "");
  const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iPhone" : /Windows/i.test(ua) ? "Windows" : /Mac OS X/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "unknown system";
  let b = /Edg\/(\d+)/.exec(ua) ? "Edge " + RegExp.$1 : /SamsungBrowser\/(\d+)/.exec(ua) ? "Samsung Internet " + RegExp.$1 :
    /(?:Chrome|CriOS)\/(\d+)/.exec(ua) ? "Chrome " + RegExp.$1 : /(?:Firefox|FxiOS)\/(\d+)/.exec(ua) ? "Firefox " + RegExp.$1 :
    /Version\/(\d+).*Safari/.exec(ua) ? "Safari " + RegExp.$1 : "unknown browser";
  if (/wv\)|; wv/.test(ua) || /FBAN|FBAV|Instagram|WhatsApp/i.test(ua)) b += " (in-app)";
  return b + " on " + os;
}
// A message is kept short and stripped of anything that looks like an email or a long number.
function cleanMsg(s) { return String(s || "").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").replace(/\d{8,}/g, "[number]").replace(/\s+/g, " ").trim().slice(0, 180); }
function cleanPage(s) { return String(s || "").replace(/[^a-zA-Z0-9_\-\/\.]/g, "").slice(0, 40); }

// Automated visitors are not people: Claude's own checks, test browsers and crawlers never count.
const NOT_A_PERSON = /Claude-User|Claude-Agent|Claude-Web|ClaudeBot|Anthropic|HeadlessChrome|Playwright|Puppeteer|Lighthouse|bot\b|crawler|spider|curl\/|python-requests|node-fetch/i;
function isAutomated(ua) { return !ua || NOT_A_PERSON.test(String(ua)); }

function emptyHour() { return { o: 0, d: {}, c: {}, p: 0, t: 0 }; }
function add(into, name, n) { into.c[name] = (into.c[name] || 0) + n; }

async function record(ev, ua) {
  const st = store(), now = Date.now(), { day, hour } = istParts(now);
  const doc = (await st.get(day, { type: "json" })) || { h: {}, e: [] };
  const hr = doc.h[hour] || (doc.h[hour] = emptyHour());
  const vid = ev.vid;
  if (ev.name === "open") {
    hr.o += 1;
    if (vid && (hr.d[vid] || Object.keys(hr.d).length < MAX_DEVICES_PER_HOUR)) hr.d[vid] = (hr.d[vid] || 0) + 1;
  } else if (ev.name === "error") {
    if (doc.e.length < MAX_ERRORS_PER_DAY) doc.e.push({ t: now, m: cleanMsg(ev.msg), p: cleanPage(ev.page), b: browserOf(ua), v: vid });
    add(hr, "error", 1);
  } else if (ev.name === "photos_added") { hr.p += ev.n; add(hr, "photos_added", ev.n); }
  else if (ev.name === "dates_added") { hr.t += ev.n; add(hr, "dates_added", ev.n); }
  else add(hr, ev.name, 1);
  await st.setJSON(day, doc);
}

function blank() { return { opens: 0, devices: 0, start: 0, result: 0, upload_start: 0, photos_added: 0, dates_added: 0, preview: 0, generate: 0,
  pay_digital: 0, pay_print: 0, claimed_digital: 0, claimed_print: 0, claimed_revenue: 0, ics: 0, errors: 0 }; }

function summarise(buckets) {
  const s = blank(), dev = {};
  for (const b of buckets) {
    s.opens += b.o;
    for (const k of Object.keys(b.d)) dev[k] = (dev[k] || 0) + b.d[k];
    const c = b.c || {};
    s.start += c.start || 0; s.result += c.result || 0;
    s.upload_start += c.upload_start || 0; s.photos_added += c.photos_added || 0; s.dates_added += c.dates_added || 0;
    s.preview += c.preview || 0; s.generate += c.generate || 0;
    s.pay_digital += c.pay_digital || 0; s.pay_print += c.pay_print || 0;
    s.claimed_digital += c.claimed_digital || 0; s.claimed_print += c.claimed_print || 0;
    s.ics += c.ics || 0; s.errors += c.error || 0;
  }
  s.devices = Object.keys(dev).length;
  s.claimed_revenue = s.claimed_digital * PRICE.digital + s.claimed_print * PRICE.print;
  return { s, dev };
}

async function read() {
  const st = store(), now = Date.now(), cur = istParts(now);
  const dayKeys = [];
  for (let i = 0; i < DAYS_KEPT; i++) dayKeys.push(istParts(now - i * 86400000).day);
  const docs = {};
  for (const k of dayKeys) docs[k] = (await st.get(k, { type: "json" })) || { h: {}, e: [] };
  const all = []; // { start, b }
  for (const k of dayKeys) for (const h of Object.keys(docs[k].h)) all.push({ start: bucketStart(k, h), b: docs[k].h[h], day: k });
  const hourNow = bucketStart(cur.day, cur.hour);
  const inLast = hrs => all.filter(x => x.start > hourNow - hrs * 3600000 && x.start <= hourNow).map(x => x.b);
  const d24 = summarise(inLast(24)), d7 = summarise(inLast(168));
  const days = dayKeys.slice(0, 7).map(k => { const r = summarise(all.filter(x => x.day === k).map(x => x.b)); return Object.assign({ day: k }, r.s); });
  const visitors = Object.keys(d24.dev).map(id => ({ id: "v-" + id.slice(0, 6), opens: d24.dev[id] })).sort((a, b) => b.opens - a.opens).slice(0, 25);
  const errors = [];
  for (const k of dayKeys) for (const e of docs[k].e) if (e.t > now - 7 * 86400000) errors.push({ at: new Date(e.t).toISOString(), message: e.m, page: e.p, browser: e.b, visitor: e.v ? "v-" + String(e.v).slice(0, 6) : "" });
  errors.sort((a, b) => b.at.localeCompare(a.at));
  const pays = await confirmedPayments(now);
  d24.s.confirmed_49 = pays.d24["49"]; d24.s.confirmed_99 = pays.d24["99"];
  d7.s.confirmed_49 = pays.d7["49"]; d7.s.confirmed_99 = pays.d7["99"];
  d24.s.confirmed_revenue = pays.d24["49"] * PRICE.digital + pays.d24["99"] * PRICE.print;
  d7.s.confirmed_revenue = pays.d7["49"] * PRICE.digital + pays.d7["99"] * PRICE.print;
  return { generatedAt: new Date(now).toISOString(), timezone: "Asia/Kolkata", last24h: d24.s, last7d: d7.s, days, visitors24h: visitors, errors: errors.slice(0, 30),
    revenueNote: "Confirmed means Razorpay itself reported the payment. Unlocked means the buyer then got their files with it." };
}

// Payments Razorpay itself reported for the calendar (kept by cal27-pay.js). Counts only: amount and time, nothing else is read out.
async function confirmedPayments(now, payStore) {
  const out = { d24: { "49": 0, "99": 0 }, d7: { "49": 0, "99": 0 } };
  try {
    const s = payStore || getStore({ name: "vaara-cal27-pay", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
    const { blobs } = await s.list({ prefix: "p-" });
    for (const b of (blobs || []).slice(0, 500)) {
      const r = await s.get(b.key, { type: "json" });
      if (!r || !r.at) continue;
      const tier = r.amount >= 9900 ? "99" : r.amount >= 4900 ? "49" : "";
      if (!tier) continue;
      if (r.at > now - 7 * 86400000) out.d7[tier] += 1;
      if (r.at > now - 86400000) out.d24[tier] += 1;
    }
  } catch (e) {}
  return out;
}

// Plain-text counts for Instinct and the digests. Only totals, never a device id or an error message.
const LINES = [
  ["Unique devices (people)", s => s.devices], ["Page opens", s => s.opens], ["Tapped Pick my photos", s => s.start],
  ["Uploads started", s => s.upload_start], ["Photos added", s => s.photos_added], ["Reached their finished calendar", s => s.result],
  ["Birthdays and anniversaries entered", s => s.dates_added], ["Pay button tapped, Rs 49", s => s.pay_digital],
  ["Pay button tapped, Rs 99", s => s.pay_print], ["Payments Razorpay confirmed, Rs 49", s => s.confirmed_49 || 0],
  ["Payments Razorpay confirmed, Rs 99", s => s.confirmed_99 || 0], ["Revenue confirmed, Rs", s => s.confirmed_revenue || 0],
  ["Files unlocked, Rs 49", s => s.claimed_digital], ["Files unlocked, Rs 99", s => s.claimed_print],
  ["Phone reminder files downloaded", s => s.ics], ["Errors on the page", s => s.errors]
];
const DAY_LINES = [["people", s => s.devices], ["Pick my photos", s => s.start], ["finished calendar", s => s.result],
  ["pay taps", s => s.pay_digital + s.pay_print], ["files unlocked", s => s.claimed_digital + s.claimed_print]];
function publicText(r) {
  const at = new Date(r.generatedAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
  const w = Math.max(...LINES.map(l => l[0].length)) + 2;
  const out = ["Vaara 2027 photo calendar (getvaara.com/2027): usage counts", "Checked " + at + " India time. Counts only, nothing about any person.",
    "Not counted: the owner's own phones, Claude's checks, test browsers and search crawlers.",
    "Counting started 5 Dec 2026 at 11:54 India time. Numbers can be up to 15 minutes old.", "",
    "".padEnd(w) + "Last 24 hours".padStart(14) + "Last 7 days".padStart(14)];
  for (const [label, f] of LINES) out.push(label.padEnd(w) + String(f(r.last24h)).padStart(14) + String(f(r.last7d)).padStart(14));
  out.push("", "By day (India dates), newest first:");
  for (const d of r.days.filter(x => x.day >= "2026-12-05")) out.push(d.day + ": " + DAY_LINES.map(([l, f]) => l + " " + f(d)).join(", "));
  out.push("", "Confirmed = Razorpay itself reported the payment. Unlocked = the buyer then got their files with it.");
  return out.join("\n") + "\n";
}

// getvaara.com/2027-stats is a rewrite to this function. Netlify hands the function the visitor's own path and query,
// not the ?view=public written in netlify.toml, so the path is checked as well.
function isPublicView(event) {
  const q = (event && event.queryStringParameters) || {};
  const where = String((event && (event.path || "")) || "") + " " + String((event && event.rawUrl) || "");
  return q.view === "public" || /\/2027-stats\/?(\?|\s|$)/.test(where);
}

exports.handler = async function (event) {
  try {
    if (event.httpMethod === "POST") {
      const h = event.headers || {}, origin = h.origin || h.Origin || h.referer || h.Referer || "";
      if (!require("./_allowed-origins").some(o => origin.startsWith(o))) return reply(403, { error: "Forbidden" });
      let b = {}; try { b = JSON.parse(event.body || "{}"); } catch (e) {}
      const name = String(b.name || "");
      if (!NAMES.includes(name)) return reply(200, { ok: true }); // unknown names are ignored
      if (isAutomated(h["user-agent"] || h["User-Agent"])) return reply(200, { ok: true }); // not a person: not counted
      if (await overLimit(event, "calstats", 120, 10 * 60 * 1000)) return TOO_MANY;
      const vid = String(b.vid || "").replace(/[^a-f0-9]/gi, "").slice(0, 8).toLowerCase();
      const n = (name === "photos_added" || name === "dates_added") ? Math.max(0, Math.min(60, parseInt(b.n, 10) || 0)) : 1;
      if ((name === "photos_added" || name === "dates_added") && !n) return reply(200, { ok: true });
      await record({ name, vid, n, msg: b.msg, page: b.page }, h["user-agent"] || h["User-Agent"]);
      return reply(200, { ok: true });
    }
    if (event.httpMethod !== "GET") return reply(405, { error: "Method not allowed" });
    if (isPublicView(event)) {
      return { statusCode: 200, body: publicText(await read()), headers: { "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=300", "Netlify-CDN-Cache-Control": "public, s-maxage=900, stale-while-revalidate=300",
        "X-Robots-Tag": "noindex, nofollow, noarchive" } };
    }
    if (!canRead(event)) return reply(403, { error: "owner only" });
    return reply(200, await read());
  } catch (e) {
    return reply(500, { error: "stats_unavailable" });
  }
};
exports._browserOf = browserOf;
exports._cleanMsg = cleanMsg;
exports._isAutomated = isAutomated;
exports._publicText = publicText;
exports._confirmedPayments = confirmedPayments;
