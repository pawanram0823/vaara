// Scheduled every 15 minutes (see netlify.toml). The parent-planner reminder
// engine. For each parent who set up reminders (via parent-reminder-save.js),
// at their chosen time of day it looks N days ahead on the class schedule and
// sends ONE push covering whatever is relevant to them:
//   - their child's communal meal day (with what to bring), personal
//   - half days and holidays, class-wide
//   - a pending swap waiting on their decision
//
// Timing is "within the half hour after your chosen time" -- the cron wakes
// every 15 min and each reminder is due for a 30-minute window. It never
// re-sends the same item: every item is marked once it goes out.
//
// Stop instantly, no deploy: set PARENT_REMINDERS_KILL_SWITCH=1 on Netlify.
const { getStore } = require("@netlify/blobs");
const webpush = require("web-push");
const { addReminderCounts } = require("./_reminder-stats.js");

const WINDOW_MIN = 30; // a reminder is due from its time until this many minutes later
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

function inWindow(record, now) {
  const { minutes } = istParts(now);
  const start = timeToMinutes(record.time);
  return minutes >= start && minutes < start + WINDOW_MIN;
}

// Build the due reminder lines for this parent. Calendar items look at the
// target date (today + leadDays); a pending swap awaiting them is included
// regardless of date, because it is a thing to act on now.
function buildReminders(record, rota, now, suffix) {
  suffix = suffix || "";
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

  // Class-wide: half days and holidays on the target date.
  for (const e of rota.events || []) {
    if (e.date !== target) continue;
    if (e.type === "halfday") {
      lines.push("Half day " + leadPhrase(lead) + " (" + prettyDate(target) + ")");
      keys.push(target + "|halfday" + suffix);
    } else if (e.type === "holiday") {
      lines.push((e.title || "Holiday") + " " + leadPhrase(lead) + " (" + prettyDate(target) + ")");
      keys.push(target + "|holiday" + suffix);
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

exports.handler = async function () {
  if (process.env.PARENT_REMINDERS_KILL_SWITCH === "1") {
    console.log("Parent reminders kill switch is on -- skipping.");
    return { statusCode: 200, body: "kill switch on" };
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    console.error("Parent reminders: VAPID keys not configured, nothing sent.");
    return { statusCode: 500, body: "VAPID keys missing" };
  }
  const now = new Date();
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

  for (const b of blobs) {
    const record = await prefs.get(b.key, { type: "json" });
    if (!record || !inWindow(record, now)) continue;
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
      const { lines, keys } = buildReminders(Object.assign({}, record, { children: classes[rid] }), rota, now, suffix);
      for (let i = 0; i < lines.length; i++) {
        // Only the items we haven't already sent; a class-wide line shared by two classes goes once.
        if (sent[keys[i]]) { seenLines.add(lines[i]); continue; }
        if (!seenLines.has(lines[i])) { seenLines.add(lines[i]); fresh.push(lines[i]); }
        freshKeys.push(keys[i]); // marked even when the line was already said for the other class
      }
    }
    if (!anyRota) continue;
    if (!fresh.length) { results.skippedNoItems++; continue; }
    results.due++;

    const sub = await subs.get(b.key, { type: "json" });
    if (!sub || !sub.subscription) { results.failed++; lastError = "no saved subscription"; continue; }

    const title = fresh.length === 1 ? "School reminder" : "A few school reminders";
    const payload = JSON.stringify({
      title,
      body: fresh.join("\n"),
      url: "https://getvaara.com/parentplanner",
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
};

// test seams
exports.istParts = istParts;
exports.addDaysISO = addDaysISO;
exports.inWindow = inWindow;
exports.buildReminders = buildReminders;
exports.pruneSent = pruneSent;
exports.WINDOW_MIN = WINDOW_MIN;
