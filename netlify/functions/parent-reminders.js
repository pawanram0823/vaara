// Scheduled once an hour, on the hour India time (see netlify.toml). The parent-planner reminder
// engine. For each parent who set up reminders (via parent-reminder-save.js),
// at their chosen time of day it looks N days ahead on the class schedule and
// sends ONE push covering whatever is relevant to them:
//   - their child's communal meal day (with what to bring), personal
//   - half days and holidays, class-wide
//   - a pending swap waiting on their decision
//
// Timing is "at the first whole hour at or after your chosen time" -- the cron
// wakes once an hour and each reminder is due for the 60 minutes after its time,
// so 7:00 PM goes at 7:00 PM and 7:30 PM goes at 8:00 PM. It never re-sends the
// same item: every item is marked once it goes out.
//
// Stop instantly, no deploy: set PARENT_REMINDERS_KILL_SWITCH=1 on Netlify.
const { getStore } = require("@netlify/blobs");
const webpush = require("web-push");
const { addReminderCounts } = require("./_reminder-stats.js");
const SU = require("../../js/standups.js");

const WINDOW_MIN = 60; // a reminder is due from its time until this many minutes later: one hourly run catches it
const DEFAULT_TIME = "19:00";
const DEFAULT_LEAD = 2;

// IST has no DST, so a fixed offset is exact.
function istParts(now) {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const iso = ist.toISOString();
  return { date: iso.slice(0, 10), minutes: ist.getUTCHours() * 60 + ist.getUTCMinutes() };
}
function addDaysISO(dateISO, n) {
  const d = new Date(dateISO + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm || DEFAULT_TIME).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}
function prettyDate(dateISO) {
  return new Date(dateISO + "T00:00:00Z").toLocaleDateString("en-GB", {
    weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
  });
}
function leadPhrase(n) {
  return n === 0 ? "today" : n === 1 ? "tomorrow" : "in " + n + " days";
}
function lower(s) { return String(s || "").trim().toLowerCase(); }

// Minutes since the chosen time, counted across midnight, so an 11:30 PM
// reminder still goes out at the midnight run instead of being skipped.
function inWindow(record, now) {
  const { minutes } = istParts(now);
  const start = timeToMinutes(record.time);
  return (minutes - start + 1440) % 1440 < WINDOW_MIN;
}

// Build the due reminder lines for this parent. Calendar items look at the
// target date (today + leadDays); a pending swap awaiting them is included
// regardless of date, because it is a thing to act on now.
// What the "all school dates" choice adds on top of the essentials. Ordinary days the school lists are never news.
const NOT_NEWS = /^\s*(regular|normal)\s+(working|school)\s+day\s*$/i;
function firstName(n) { return String(n || "").trim().split(/\s+/)[0]; }
function buildReminders(record, rota, now, suffix, extras) {
  suffix = suffix || "";
  extras = extras || {};
  const everything = record.scope !== "essentials";
  const { date: today } = istParts(now);
  const lead = Number.isFinite(record.leadDays) ? record.leadDays : DEFAULT_LEAD;
  const target = addDaysISO(today, lead);
  const kids = (record.children || []).map(lower).filter(Boolean);
  const lines = [];
  const keys = [];

  // The parent's own child's communal meal day, with what to bring.
  if (kids.length) {
    for (const d of rota.days || []) {
      if (d.date !== target) continue;
      if (kids.indexOf(lower(d.child)) === -1) continue;
      let line = d.child + "'s communal meal day " + leadPhrase(lead) + " (" + prettyDate(target) + ")";
      if (d.groceries) line += ". Bring: " + d.groceries;
      lines.push(line);
      keys.push(target + "|meal" + suffix);
    }
  }

  // Class-wide: half days and holidays on the target date. A half day the school lists as an event (Community
  // Service Day) counts too. With "all school dates": parent meetings and whole-class events as well.
  const maybe = (e) => (e.tentative ? " Date may change." : "");
  for (const e of rota.events || []) {
    if (e.date !== target || NOT_NEWS.test(e.title || "")) continue;
    if (e.type === "halfday") {
      lines.push("Half day " + leadPhrase(lead) + " (" + prettyDate(target) + ")" + maybe(e));
      keys.push(target + "|halfday" + suffix);
    } else if (e.half) {
      lines.push("Half day " + leadPhrase(lead) + " (" + prettyDate(target) + "): " + (e.title || "school event") + ". Pick up at 11:30." + maybe(e));
      keys.push(target + "|halfday" + suffix);
    } else if (e.type === "holiday") {
      lines.push((e.title || "Holiday") + " " + leadPhrase(lead) + " (" + prettyDate(target) + ")" + maybe(e));
      keys.push(target + "|holiday" + suffix);
    } else if (everything && e.type === "meeting") {
      lines.push((e.title || "Parent meeting") + " " + leadPhrase(lead) + " (" + prettyDate(target) + ")" + maybe(e));
      keys.push(target + "|meeting|" + lower(e.title) + suffix);
    } else if (everything && (e.type === "event" || e.type === "outing")) {
      lines.push((e.title || "Class event") + " " + leadPhrase(lead) + " (" + prettyDate(target) + ")" + maybe(e));
      keys.push(target + "|event|" + lower(e.title) + suffix);
    }
  }

  // With "all school dates": this family's stand-up or parent observation slot, from the school's sign-up sheets.
  if (everything && kids.length && Array.isArray(extras.standups)) {
    const firsts = kids.map(firstName);
    for (const ev of extras.standups) {
      if (ev.date !== target) continue;
      for (const sl of ev.slots || []) {
        if (!sl.name || firsts.indexOf(lower(sl.name)) === -1) continue;
        const what = ev.kind === "observation" ? "parent observation" : "stand-up";
        lines.push(sl.name + "'s " + what + " " + leadPhrase(lead) + " (" + prettyDate(target) + ")" + (sl.start ? ", " + sl.start : "") + ".");
        keys.push(target + "|" + ev.kind + "|" + lower(sl.name) + suffix);
      }
    }
  }

  // A swap waiting on this parent to accept or decline (their child is the one
  // being asked for). Event-driven, not tied to the lead window.
  if (kids.length) {
    for (const p of rota.proposals || []) {
      if (kids.indexOf(lower(p.bChild)) === -1) continue;
      lines.push((p.aChild || "A family") + "'s family asked to swap meal days. Tap to accept or decline.");
      keys.push("swap|" + p.pid);
    }
  }

  return { lines, keys, target };
}

// Drop sent-markers that no longer matter: calendar items for dates now past,
// and swaps whose proposal is gone. Keeps the record from growing forever.
function pruneSent(sent, rota, today) {
  const live = {};
  const openSwaps = new Set((rota.proposals || []).map((p) => "swap|" + p.pid));
  for (const k of Object.keys(sent || {})) {
    if (k.indexOf("swap|") === 0) {
      if (openSwaps.has(k)) live[k] = sent[k];
    } else {
      const date = k.split("|")[0];
      if (date >= today) live[k] = sent[k];
    }
  }
  return live;
}

// The swap-request ping only goes out between 7 am and 9 pm, India time.
function awakeHours(now) { const { minutes } = istParts(now); return minutes >= 7 * 60 && minutes < 21 * 60; }

// The school's stand-up and parent observation sign-up sheets (Brahmakamala). Each month's stand-up tab has its own
// id (gid): add the new month here when the school adds its tab, the same way as in meal-rota-sync.js.
const STANDUP_CLASS = "kvhgc967";
const STANDUP_SHEET = "1fieZAnbftj16fnSbub442OnMwjvPCyWV5NaRzIAPYIU";
const STANDUP_TABS = [{ name: "Nov 2026", gid: "1254892431" }, { name: "Dec 2026", gid: "852403132" }];
const OBSERVE_SHEET = "1BTW2SziIYJYfOeG9ffi_nnEVjAPLOzYfjv1jiGZPEfk";
const OBSERVE_GID = "0";
let sheetReader = null; // test seam
async function loadStandups(today) {
  const cache = getStore({ name: "vaara-meal-rota-sync", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
  let c = null;
  try { c = await cache.get("standups", { type: "json" }); } catch (e) { /* none yet */ }
  if (c && Array.isArray(c.sheets) && Date.now() - (c.t || 0) < 60 * 60 * 1000) return SU.parse(c.sheets, today);
  const read = sheetReader || (async (id, gid) => {
    const got = await require("./_sheet-fetch.js").fetchCsvTab(id, gid);
    return got.error ? null : require("./meal-rota-sync.js")._csv(got.text);
  });
  const sheets = [];
  for (const t of STANDUP_TABS) { const rows = await read(STANDUP_SHEET, t.gid); if (rows) sheets.push({ name: t.name, rows }); }
  const obs = await read(OBSERVE_SHEET, OBSERVE_GID);
  if (obs) sheets.push({ name: "Parent observation", kind: "observation", rows: obs });
  if (!sheets.length) return c && Array.isArray(c.sheets) ? SU.parse(c.sheets, today) : []; // keep the last good read
  try { await cache.setJSON("standups", { t: Date.now(), sheets }); } catch (e) { /* the read still counts */ }
  return SU.parse(sheets, today);
}

async function run(now) {
  if (process.env.PARENT_REMINDERS_KILL_SWITCH === "1") {
    console.log("Parent reminders kill switch is on -- skipping.");
    return { statusCode: 200, body: "kill switch on" };
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    console.error("Parent reminders: VAPID keys not configured, nothing sent.");
    return { statusCode: 500, body: "VAPID keys missing" };
  }
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const prefs = getStore({ name: "vaara-parent-reminders", ...opts });
  const subs = getStore({ name: "vaara-push-subscriptions", ...opts });
  const rotas = getStore({ name: "vaara-meal-rotas", ...opts });

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );

  const rotaCache = {};
  async function getRota(id) {
    if (!(id in rotaCache)) rotaCache[id] = await rotas.get(id, { type: "json" });
    return rotaCache[id];
  }

  const results = { checked: 0, due: 0, sent: 0, failed: 0, expired: 0, skippedNoItems: 0 };
  let lastError = "";
  const { blobs } = await prefs.list();
  const { date: today } = istParts(now);

  // Stand-up and parent-observation slots, read from the school's sheets at most once an hour (only when needed).
  let standupsP = null;
  const getStandups = () => (standupsP = standupsP || loadStandups(today).catch(() => []));

  for (const b of blobs) {
    const record = await prefs.get(b.key, { type: "json" });
    if (!record) continue;
    // A swap request is sent within the hour, whatever the parent's reminder time, but never at night.
    const swapsOnly = !inWindow(record, now);
    if (swapsOnly && !awakeHours(now)) continue;
    results.checked++;

    // Every class this phone follows (older records only have the one rotaId).
    const classes = record.classes && Object.keys(record.classes).length
      ? record.classes
      : { [record.rotaId || "kvhgc967"]: record.children || [] };
    const sent = record.sent || {};
    const fresh = [];
    const freshKeys = [];
    const seenLines = new Set();
    const allProposals = [];
    let anyRota = false;
    for (const rid of Object.keys(classes)) {
      const rota = await getRota(rid);
      if (!rota || !Array.isArray(rota.days)) continue;
      anyRota = true;
      for (const p of rota.proposals || []) allProposals.push(p);
      const suffix = Object.keys(classes).length > 1 ? "|" + rid : "";
      if (swapsOnly && !(rota.proposals || []).length) continue;
      const extras = !swapsOnly && rid === STANDUP_CLASS && record.scope !== "essentials" ? { standups: await getStandups() } : {};
      const { lines, keys } = buildReminders(Object.assign({}, record, { children: classes[rid] }), rota, now, suffix, extras);
      for (let i = 0; i < lines.length; i++) {
        if (swapsOnly && keys[i].indexOf("swap|") !== 0) continue;
        // Only the items we haven't already sent; a class-wide line shared by two classes goes once.
        if (sent[keys[i]]) { seenLines.add(lines[i]); continue; }
        if (!seenLines.has(lines[i])) { seenLines.add(lines[i]); fresh.push(lines[i]); }
        freshKeys.push(keys[i]); // marked even when the line was already said for the other class
      }
    }
    if (!anyRota) continue;
    if (!fresh.length) { if (!swapsOnly) results.skippedNoItems++; continue; }
    results.due++;

    const sub = await subs.get(b.key, { type: "json" });
    if (!sub || !sub.subscription) { results.failed++; lastError = "no saved subscription"; continue; }

    const title = fresh.length === 1 ? "School reminder" : "A few school reminders";
    const payload = JSON.stringify({
      title,
      body: fresh.join("\n"),
      // from=reminder is counted as how the page was opened; go=yourday opens the family's own day, with the grocery list.
      // A path, not a full address: the tap opens on the address the phone signed up on (getvaara.com or the old
      // vaaram.netlify.app), so it never has to jump to another site.
      url: "/parentplanner?from=reminder" + (freshKeys.some(k => k.indexOf("|meal") > 0) ? "&go=yourday" : ""),
    });

    try {
      await webpush.sendNotification(sub.subscription, payload);
      const ts = Date.now();
      for (const k of freshKeys) sent[k] = ts;
      record.sent = pruneSent(sent, { proposals: allProposals }, today);
      await prefs.setJSON(b.key, record);
      results.sent++;
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        await subs.delete(b.key);
        await prefs.delete(b.key);
        results.expired++;
        lastError = err.statusCode + " subscription expired";
      } else {
        console.error("Parent reminder failed for " + b.key + ":", err.message);
        results.failed++;
        lastError = (err.statusCode ? err.statusCode + " " : "") + (err.message || "send failed");
      }
    }
  }

  try { await addReminderCounts(results, lastError); } catch (e) { /* counting must never break the reminders */ }
  console.log("Parent reminder results:", JSON.stringify(results));
  return { statusCode: 200, body: JSON.stringify(results) };
}
exports.handler = async function () { return run(new Date()); };
exports._runAt = run; // test seam: run the job as if it were this moment

// test seams
exports.istParts = istParts;
exports.addDaysISO = addDaysISO;
exports.inWindow = inWindow;
exports.buildReminders = buildReminders;
exports.pruneSent = pruneSent;
exports.WINDOW_MIN = WINDOW_MIN;
exports.awakeHours = awakeHours;
exports._setSheetReaderForTest = (fn) => { sheetReader = fn; };
