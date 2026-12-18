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
const { fixSchoolDates } = require("./_school-date-fixes.js"); // dates the school changed after its sheets were written

const WINDOW_MIN = 60; // a reminder is due from its time until this many minutes later: one hourly run catches it
// Anyone who never chose a time or a day uses this: 8:30 PM, the day before.
const DEFAULT_TIME = "20:30";
const DEFAULT_LEAD = 1;
// What the page and the server used to fill in when the parent had not chosen. A record saved before the
// timeSet/leadSet marks existed that still holds one of these never had a real choice, so it gets the default.
const OLD_FILLED_TIME = "19:00";
const OLD_FILLED_LEAD = 2;

// This person's own setting, the one thing every send reads: days before, time of day, and whether it is their
// choice ("own") or the default.
function settingOf(record) {
  record = record || {};
  const t = String(record.time || "");
  const validT = /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const timeOwn = validT && (record.timeSet === true || (record.timeSet === undefined && t !== OLD_FILLED_TIME));
  const l = record.leadDays;
  const validL = Number.isInteger(l) && l >= 0 && l <= 7;
  const leadOwn = validL && (record.leadSet === true || (record.leadSet === undefined && l !== OLD_FILLED_LEAD));
  return {
    leadDays: leadOwn ? l : DEFAULT_LEAD,
    time: timeOwn ? t : DEFAULT_TIME,
    source: timeOwn && leadOwn ? "own" : !timeOwn && !leadOwn ? "default" : timeOwn ? "own time, default days" : "own days, default time",
  };
}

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
  const start = timeToMinutes(settingOf(record).time);
  return (minutes - start + 1440) % 1440 < WINDOW_MIN;
}

// When this person's reminder for a date is meant to go, all from one setting: the day the chosen time falls on
// (yesterday, when the midnight run sends an 11:30 PM one), the date it is about (that day + days before), the
// computed send time, and the "tomorrow" / "in N days" words. The words and the send can never disagree.
function planFor(record, now) {
  const setting = settingOf(record);
  const { date: today, minutes } = istParts(now);
  const start = timeToMinutes(setting.time);
  const crossedMidnight = (minutes - start + 1440) % 1440 < WINDOW_MIN && minutes < start;
  const sendDate = crossedMidnight ? addDaysISO(today, -1) : today;
  return {
    setting,
    lead: setting.leadDays,
    target: addDaysISO(sendDate, setting.leadDays),
    sendAt: sendDate + " " + setting.time + " IST",
    phrase: leadPhrase(setting.leadDays),
  };
}
function istStamp(now) { return new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ") + " IST"; }

// Build the due reminder lines for this parent. Calendar items look at the
// target date (today + leadDays); a pending swap awaiting them is included
// regardless of date, because it is a thing to act on now.
// What the "all school dates" choice adds on top of the essentials. Ordinary days the school lists are never news.
const NOT_NEWS = /^\s*(regular|normal)\s+(working|school)\s+day\s*$/i;
function firstName(n) { return String(n || "").trim().split(/\s+/)[0]; }
// The school's sheet words 19 Dec as "Kriyothsava / Family Photo". Kriyothsava (12 Dec) is over and that day is just the
// photo, so no reminder names Kriyothsava: the "Kriyothsava /" part is dropped from any title before lines are built.
const ENDED_PREFIX = /^\s*kriyothsava\s*\/\s*/i;
function withoutEndedPrefix(rota) {
  if (!rota || !Array.isArray(rota.events) || !rota.events.some(e => e && ENDED_PREFIX.test(e.title || ""))) return rota;
  return Object.assign({}, rota, { events: rota.events.map(e => e && ENDED_PREFIX.test(e.title || "") ? Object.assign({}, e, { title: e.title.replace(ENDED_PREFIX, "") }) : e) });
}
function buildReminders(record, rota, now, suffix, extras) {
  rota = withoutEndedPrefix(rota);
  if (rota && Array.isArray(rota.events)) rota = Object.assign({}, rota, { events: fixSchoolDates(rota.events) });
  suffix = suffix || "";
  extras = extras || {};
  const everything = record.scope !== "essentials";
  const plan = planFor(record, now);
  const target = plan.target;
  const when = plan.phrase; // the "tomorrow" / "in N days" words, from the same setting as the send
  const kids = (record.children || []).map(lower).filter(Boolean);
  const lines = [];
  const keys = [];
  const items = []; // what each line is about, for the send log: { event, date }
  const about = (event, date) => items.push({ event, date });

  // The parent's own child's communal meal day, with what to bring.
  if (kids.length) {
    for (const d of rota.days || []) {
      if (d.date !== target) continue;
      if (kids.indexOf(lower(d.child)) === -1) continue;
      let line = d.child + "'s communal meal day " + when + " (" + prettyDate(target) + ")";
      if (d.groceries) line += ". Bring: " + d.groceries;
      lines.push(line);
      keys.push(target + "|meal" + suffix);
      about(d.child + "'s communal meal day", target);
    }
  }

  // Class-wide: half days and holidays on the target date. A half day the school lists as an event (Community
  // Service Day) counts too. With "all school dates": parent meetings and whole-class events as well.
  const maybe = (e) => (e.tentative ? " Date may change." : "");
  for (const e of rota.events || []) {
    if (e.date !== target || NOT_NEWS.test(e.title || "")) continue;
    if (e.lastDay) {
      // The last school day before a break: everyone gets it, because it says whether pickup changes.
      lines.push(e.title + " " + when + " (" + prettyDate(target) + "). " + (e.note || ""));
      keys.push(target + "|lastday" + suffix);
      about(e.title, target);
    } else if (e.type === "halfday") {
      lines.push("Half day " + when + " (" + prettyDate(target) + ")" + maybe(e));
      keys.push(target + "|halfday" + suffix);
      about(e.title || "Half day", target);
    } else if (e.half) {
      lines.push("Half day " + when + " (" + prettyDate(target) + "): " + (e.title || "school event") + ". Pick up at 11:30." + maybe(e));
      keys.push(target + "|halfday" + suffix);
      about(e.title || "Half day", target);
    } else if (e.type === "holiday") {
      // The first day of a break ("Christmas Holidays") says the break starts, and when school reopens.
      const evs = rota.events || [];
      const starts = /holidays\b/i.test(e.title || "") && !evs.some(o => o && o.type === "holiday" && o.title === e.title && o.date < e.date && o.date >= addDaysISO(e.date, -3));
      const reopen = starts ? evs.find(o => o && /reopen/i.test(o.title || "") && o.date > e.date && o.date <= addDaysISO(e.date, 21)) : null;
      if (starts) lines.push(e.title + " start " + when + " (" + prettyDate(target) + "). No school" + (reopen ? " until school reopens on " + prettyDate(reopen.date) : "") + "." + maybe(e));
      else lines.push((e.title || "Holiday") + " " + when + " (" + prettyDate(target) + ")" + maybe(e));
      keys.push(target + "|holiday" + suffix);
      about(e.title || "Holiday", target);
    } else if (everything && e.type === "meeting") {
      lines.push((e.title || "Parent meeting") + " " + when + " (" + prettyDate(target) + ")" + maybe(e));
      keys.push(target + "|meeting|" + lower(e.title) + suffix);
      about(e.title || "Parent meeting", target);
    } else if (everything && (e.type === "event" || e.type === "outing")) {
      lines.push((e.title || "Class event") + " " + when + " (" + prettyDate(target) + ")" + maybe(e));
      keys.push(target + "|event|" + lower(e.title) + suffix);
      about(e.title || "Class event", target);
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
        lines.push(sl.name + "'s " + what + " " + when + " (" + prettyDate(target) + ")" + (sl.start ? ", " + sl.start : "") + ".");
        keys.push(target + "|" + ev.kind + "|" + lower(sl.name) + suffix);
        about(sl.name + "'s " + what, target);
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
      about("Swap request from " + (p.aChild || "a family"), p.aDate || p.date || "");
    }
  }

  return { lines, keys, target, items, plan };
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
    const freshItems = [];
    let plan = null;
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
      const built = buildReminders(Object.assign({}, record, { children: classes[rid] }), rota, now, suffix, extras);
      const { lines, keys } = built;
      plan = built.plan;
      for (let i = 0; i < lines.length; i++) {
        if (swapsOnly && keys[i].indexOf("swap|") !== 0) continue;
        // Only the items we haven't already sent; a class-wide line shared by two classes goes once.
        if (sent[keys[i]]) { seenLines.add(lines[i]); continue; }
        if (!seenLines.has(lines[i])) { seenLines.add(lines[i]); fresh.push(lines[i]); }
        freshKeys.push(keys[i]); // marked even when the line was already said for the other class
        freshItems.push(Object.assign({ swap: keys[i].indexOf("swap|") === 0 }, built.items[i]));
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
      logSends(freshItems, plan, now, b.key);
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
// One log line per item sent: event name, event date, the setting used, computed send time, actual send time,
// subscription id (the anon key the phone's subscription and setting are stored under). Read them in Netlify's
// function log for parent-reminders.
function logSends(items, plan, now, key) {
  const actual = istStamp(new Date());
  const seen = new Set();
  for (const it of items) {
    const id = it.event + "|" + it.date;
    if (seen.has(id)) continue;
    seen.add(id);
    console.log("Reminder sent: " + JSON.stringify({
      event: it.event,
      eventDate: it.date,
      setting: it.swap ? "swap request, sent within the hour" : plan.setting.leadDays + " day(s) before at " + plan.setting.time + " (" + plan.setting.source + ")",
      computedSendTime: it.swap ? "within the hour" : plan.sendAt,
      actualSendTime: actual,
      runFor: istStamp(now),
      subscription: key,
    }));
  }
}
exports.handler = async function () { return run(new Date()); };
exports._runAt = run; // test seam: run the job as if it were this moment

// test seams
exports.istParts = istParts;
exports.addDaysISO = addDaysISO;
exports.inWindow = inWindow;
exports.settingOf = settingOf;
exports.planFor = planFor;
exports.leadPhrase = leadPhrase;
exports.DEFAULT_TIME = DEFAULT_TIME;
exports.DEFAULT_LEAD = DEFAULT_LEAD;
exports.buildReminders = buildReminders;
exports.pruneSent = pruneSent;
exports.WINDOW_MIN = WINDOW_MIN;
exports.awakeHours = awakeHours;
exports._setSheetReaderForTest = (fn) => { sheetReader = fn; };
