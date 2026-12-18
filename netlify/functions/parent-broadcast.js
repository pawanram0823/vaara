"use strict";
// Admin-only. One-off message to the phones that said yes to notifications for ONE class.
// Built for "December communal meal dates changed" (27 Nov 2026), written so it cannot go to the wrong people:
//   - only phones whose reminders follow the chosen class (default Brahmakamala, id kvhgc967)
//   - each phone gets its own children's new December dates, read from the class page
//   - a dry run is the default: it lists every message and who it would go to, and sends nothing
//   - sending needs &send=1 AND &confirm=<the exact number of phones in the dry run>
//   - a phone that already got this message is skipped, so opening the link twice cannot send twice
//
//   Dry run: /.netlify/functions/parent-broadcast?key=ADMIN_KEY
//   Send:    /.netlify/functions/parent-broadcast?key=ADMIN_KEY&send=1&confirm=N
const { getStore } = require("@netlify/blobs");
const webpush = require("web-push");

const CLASS_ID = "kvhgc967";
const MESSAGE_ID = "december-dates-2026-11-27";
const TITLE = "December meal dates have changed";
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function pretty(iso) { const d = new Date(iso + "T00:00:00Z"); return WD[d.getUTCDay()] + " " + d.getUTCDate() + " " + MO[d.getUTCMonth()]; }
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// The children this phone follows in the class (current shape: classes map; older records: rotaId + children).
function followed(record, classId) {
  if (record && record.classes && typeof record.classes === "object") {
    const c = record.classes[classId];
    return Array.isArray(c) ? c.filter(Boolean) : [];
  }
  if (record && (record.rotaId || "kvhgc967") === classId && Array.isArray(record.children)) return record.children.filter(Boolean);
  return [];
}

// The words on the phone: this phone's own children, their December dates from the class page.
function messageFor(children, rota) {
  const decDays = ((rota && rota.days) || []).filter(d => String(d.date).slice(0, 7) === "2026-12");
  const parts = [];
  for (const kid of children) {
    const mine = decDays.filter(d => same(d.child, kid)).map(d => pretty(d.date));
    parts.push(mine.length ? kid + ": " + mine.join(", ") : kid + " has no December date now");
  }
  if (!parts.length) return "The school updated the order. Tap to check your date.";
  return (children.length === 1 && /: /.test(parts[0]) ? children[0] + "'s December date is " + parts[0].split(": ")[1] + ". " : parts.join(". ") + ". ") + "Tap to check.";
}

// 18 Dec 2026, &msg=holidays: the school confirmed by phone that Tue 22 Dec is the last school day (full day)
// and the holidays start Wed 23 Dec. Same words for every phone, both classes, one message per phone.
const HOLIDAYS = {
  id: "holidays-2026-12-18",
  title: "School update: last day and holidays",
  body: "Tue 22 Dec is the last school day, a full day with usual pickup. Christmas holidays start Wed 23 Dec. School reopens Mon 4 Jan.",
  classes: ["kvhgc967", "4y97jjqg"],
};
exports.HOLIDAYS = HOLIDAYS;

async function holidaysHandler(q) {
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const prefs = getStore({ name: "vaara-parent-reminders", ...opts });
  const subs = getStore({ name: "vaara-push-subscriptions", ...opts });
  const done = getStore({ name: "vaara-parent-broadcasts", ...opts });
  const url = "https://getvaara.com/parentplanner";
  const { blobs } = await prefs.list();
  const targets = [];
  let notInClass = 0, noSub = 0;
  for (const b of blobs) {
    const record = await prefs.get(b.key, { type: "json" });
    const kids = [];
    HOLIDAYS.classes.forEach(c => followed(record, c).forEach(k => { if (kids.indexOf(k) < 0) kids.push(k); }));
    if (!kids.length) { notInClass++; continue; }
    const sub = await subs.get(b.key, { type: "json" });
    if (!sub || !sub.subscription) { noSub++; continue; }
    const sent = await done.get(HOLIDAYS.id + "|" + b.key, { type: "json" });
    targets.push({ key: b.key, kids, subscription: sub.subscription, already: !!sent });
  }
  const todo = targets.filter(t => !t.already);
  const vapid = () => {
    if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return false;
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com", process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
    return true;
  };
  if (q.test === "1") {
    const only = String(q.only || "");
    const hit = only.length >= 6 ? targets.filter(t => t.key.endsWith(only)) : [];
    if (hit.length !== 1) return { statusCode: 400, body: "Test not sent. 'only' must be the 6 character id from the dry run and match exactly one phone (matched " + hit.length + ")." };
    if (!vapid()) return { statusCode: 500, body: "VAPID keys not configured" };
    try { await webpush.sendNotification(hit[0].subscription, JSON.stringify({ title: "TEST: " + HOLIDAYS.title, body: HOLIDAYS.body, url })); }
    catch (e) { return { statusCode: 502, body: "Test failed: " + ((e && e.statusCode) || "error") }; }
    return { statusCode: 200, body: "Test sent to 1 phone. Nothing recorded, nobody else got anything.\n" };
  }
  if (q.send !== "1") {
    const lines = ["DRY RUN. Nothing has been sent.", "Classes: Brahmakamala and Paarijatha", "Title: " + HOLIDAYS.title, "Text: " + HOLIDAYS.body, "Opens: " + url, "",
      "Would send to " + todo.length + " phone" + (todo.length === 1 ? "" : "s") + " (" + targets.filter(t => t.already).length + " already got it, " + notInClass + " follow no class, " + noSub + " have no working subscription):", ""];
    todo.forEach((t, i) => lines.push((i + 1) + ". [" + t.kids.join(", ") + "]   id " + t.key.slice(-6)));
    lines.push("", "To send to all: add &send=1&confirm=" + todo.length + " to this address.");
    return { statusCode: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: lines.join("\n") + "\n" };
  }
  if (String(q.confirm) !== String(todo.length)) return { statusCode: 400, body: "Not sent. The confirm number must be exactly " + todo.length + " (the phones in the dry run)." };
  if (!vapid()) return { statusCode: 500, body: "VAPID keys not configured" };
  const out = await sendHolidaysTo(todo, subs, done, url);
  return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(out) };
}

async function sendHolidaysTo(todo, subs, done, url) {
  const out = { sent: 0, failed: 0 };
  for (const t of todo) {
    try {
      await webpush.sendNotification(t.subscription, JSON.stringify({ title: HOLIDAYS.title, body: HOLIDAYS.body, url }));
      await done.setJSON(HOLIDAYS.id + "|" + t.key, { at: Date.now() });
      out.sent++;
    } catch (e) {
      if (e && (e.statusCode === 410 || e.statusCode === 404)) await subs.delete(t.key);
      out.failed++;
    }
  }
  return out;
}

// Pawan, 18 Dec 2026 10:44 AM IST: "Send it on Sunday 7 pm to all those who have opted in for msgs".
// The scheduled run (holiday-broadcast-sunday) calls this: every phone with class reminders on, both classes,
// once per phone (already-sent phones are skipped, so a second run sends nothing new).
async function runHolidaysSend() {
  if (process.env.PARENT_BROADCAST_KILL_SWITCH === "1") return { off: true };
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return { error: "VAPID keys not configured" };
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com", process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const prefs = getStore({ name: "vaara-parent-reminders", ...opts });
  const subs = getStore({ name: "vaara-push-subscriptions", ...opts });
  const done = getStore({ name: "vaara-parent-broadcasts", ...opts });
  const { blobs } = await prefs.list();
  const todo = [];
  for (const b of blobs) {
    const record = await prefs.get(b.key, { type: "json" });
    if (!HOLIDAYS.classes.some(c => followed(record, c).length)) continue;
    const sub = await subs.get(b.key, { type: "json" });
    if (!sub || !sub.subscription) continue;
    if (await done.get(HOLIDAYS.id + "|" + b.key, { type: "json" })) continue;
    todo.push({ key: b.key, subscription: sub.subscription });
  }
  return sendHolidaysTo(todo, subs, done, "https://getvaara.com/parentplanner");
}
exports.runHolidaysSend = runHolidaysSend;

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  if (!q.key || q.key !== process.env.ADMIN_KEY) return { statusCode: 401, body: "Unauthorized" };
  if (process.env.PARENT_BROADCAST_KILL_SWITCH === "1") return { statusCode: 200, body: "Switched off." };
  if (q.msg === "holidays") return holidaysHandler(q);
  const classId = /^[a-z0-9]{6,12}$/.test(q.class || "") ? q.class : CLASS_ID;
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const prefs = getStore({ name: "vaara-parent-reminders", ...opts });
  const subs = getStore({ name: "vaara-push-subscriptions", ...opts });
  const rotas = getStore({ name: "vaara-meal-rotas", ...opts });
  const done = getStore({ name: "vaara-parent-broadcasts", ...opts });
  const rota = await rotas.get(classId, { type: "json" });
  if (!rota) return { statusCode: 404, body: "Class page not found." };

  const { blobs } = await prefs.list();
  const targets = [];
  let notInClass = 0, noSub = 0;
  for (const b of blobs) {
    const record = await prefs.get(b.key, { type: "json" });
    const kids = followed(record, classId);
    if (!kids.length) { notInClass++; continue; }
    const sub = await subs.get(b.key, { type: "json" });
    if (!sub || !sub.subscription) { noSub++; continue; }
    const sent = await done.get(MESSAGE_ID + "|" + b.key, { type: "json" });
    targets.push({ key: b.key, kids, body: messageFor(kids, rota), subscription: sub.subscription, already: !!sent });
  }
  const todo = targets.filter(t => !t.already);

  if (q.test === "1") {
    const only = String(q.only || "");
    const hit = only.length >= 6 ? targets.filter(t => t.key.endsWith(only)) : [];
    if (hit.length !== 1) return { statusCode: 400, body: "Test not sent. 'only' must be the 6 character id from the dry run and match exactly one phone (matched " + hit.length + ")." };
    if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return { statusCode: 500, body: "VAPID keys not configured" };
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com", process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
    try {
      await webpush.sendNotification(hit[0].subscription, JSON.stringify({ title: "TEST: " + TITLE, body: hit[0].body, url: "/" + (classId === CLASS_ID ? "brahmakamala" : "parentplanner") }));
    } catch (e) { return { statusCode: 502, body: "Test failed: " + ((e && e.statusCode) || "error") }; }
    return { statusCode: 200, body: "Test sent to 1 phone (" + hit[0].kids.join(", ") + "). Nothing recorded, nobody else got anything.\n" };
  }
  if (q.send !== "1") {
    const lines = ["DRY RUN. Nothing has been sent.", "Class: " + (rota.school || classId), "Title on every phone: " + TITLE, "Opens: https://getvaara.com/" + (classId === CLASS_ID ? "brahmakamala" : "parentplanner"), "",
      "Would send to " + todo.length + " phone" + (todo.length === 1 ? "" : "s") + " (" + targets.filter(t => t.already).length + " already got it, " + notInClass + " follow other classes or none, " + noSub + " have no working subscription):", ""];
    todo.forEach((t, i) => lines.push((i + 1) + ". " + t.body + "   [" + t.kids.join(", ") + "]   id " + t.key.slice(-6)));
    lines.push("", "Test to ONE phone first: add &test=1&only=<its id> (not recorded, so the real send is unaffected).", "To send to all: add &send=1&confirm=" + todo.length + " to this address.");
    return { statusCode: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: lines.join("\n") + "\n" };
  }
  if (String(q.confirm) !== String(todo.length)) return { statusCode: 400, body: "Not sent. The confirm number must be exactly " + todo.length + " (the phones in the dry run)." };
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return { statusCode: 500, body: "VAPID keys not configured" };
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com", process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);

  const url = "https://getvaara.com/" + (classId === CLASS_ID ? "brahmakamala" : "parentplanner");
  const out = { sent: 0, failed: 0 };
  for (const t of todo) {
    try {
      await webpush.sendNotification(t.subscription, JSON.stringify({ title: TITLE, body: t.body, url }));
      await done.setJSON(MESSAGE_ID + "|" + t.key, { at: Date.now() });
      out.sent++;
    } catch (e) {
      if (e && (e.statusCode === 410 || e.statusCode === 404)) await subs.delete(t.key);
      out.failed++;
    }
  }
  return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(out) };
};
exports._messageFor = messageFor;
exports._followed = followed;
