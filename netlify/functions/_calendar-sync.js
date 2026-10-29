"use strict";
// Pulls a parent's own calendar (the private link they pasted) into the family
// calendar as "busy" entries. Shared by the page's "Sync now" button and the
// scheduled refresh, so both behave the same way.
//
// What is stored: the link (a secret, never sent back to any browser), the
// zone offset, and per feed a little status. What is kept from the calendar:
// dates and times, and a title only if the parent turned "show titles" on.
// A failed refresh never wipes what was already there.
const cal = require("../../calendar-core.js");
const { fetchCalendar } = require("./_calendar-fetch");

const MAX_EVENTS = 600;
const PER_FEED = 200;
const BACK_DAYS = 1;
const AHEAD_DAYS = 90;
const MIN_GAP_MS = 30 * 1000;   // "Sync now" cannot be hammered
const PAUSE_AFTER = 5;          // consecutive failures before the schedule stops trying

function localToday(nowMs, tzOffsetMin) {
  return cal.toISO(new Date(nowMs + (tzOffsetMin || 0) * 60000));
}

// Mutates doc.events and doc.feeds[who]. Returns { ok, count?, error?, tooSoon? }.
async function syncFeed(doc, who, nowMs, opts) {
  opts = opts || {};
  const f = doc.feeds && doc.feeds[who];
  if (!f || !f.url) return { ok: false, error: "No calendar is connected" };
  if (!opts.force && f.lastTry && nowMs - f.lastTry < MIN_GAP_MS) return { ok: false, tooSoon: true, error: "Just synced. Try again in a moment" };
  f.lastTry = nowMs;
  const got = await fetchCalendar(f.url);
  if (got.error) {
    f.error = got.error;
    f.fails = (f.fails || 0) + 1;
    if (f.fails >= PAUSE_AFTER) f.paused = true;
    return { ok: false, error: got.error };
  }
  const today = localToday(nowMs, f.tzOffsetMin);
  const r = cal.parseICS(got.text, {
    fromDate: cal.addDays(today, -BACK_DAYS), toDate: cal.addDays(today, AHEAD_DAYS),
    tzOffsetMin: f.tzOffsetMin || 0, busyOnly: f.busyOnly !== false,
  });
  const incoming = r.events.slice(0, PER_FEED).map(e => ({ title: e.title, date: e.date, endDate: e.endDate, start: e.start, end: e.end }));
  const out = cal.replaceFeed(doc.events || [], who, incoming, MAX_EVENTS);
  doc.events = out.events;
  f.lastSync = nowMs;
  f.count = doc.events.filter(e => e.src === "feed:" + who).length;
  f.skippedRepeats = r.skipped || 0;
  f.error = "";
  f.fails = 0;
  f.paused = false;
  return { ok: true, count: f.count };
}

// Removes the link and the entries that came from it.
function disconnect(doc, who) {
  if (doc.feeds) delete doc.feeds[who];
  doc.events = (doc.events || []).filter(e => e.src !== "feed:" + who);
}

// What a browser may see: never the link itself, only where it points.
function publicDoc(doc) {
  const out = Object.assign({}, doc);
  const feeds = {};
  for (const who of cal.MEMBERS) {
    const f = doc.feeds && doc.feeds[who];
    if (!f) continue;
    let host = "";
    try { host = new URL(f.url).hostname; } catch (e) { /* leave blank */ }
    feeds[who] = { host, busyOnly: f.busyOnly !== false, lastSync: f.lastSync || 0, count: f.count || 0, error: f.error || "", paused: !!f.paused, skippedRepeats: f.skippedRepeats || 0 };
  }
  out.feeds = feeds;
  return out;
}

module.exports = { syncFeed, disconnect, publicDoc, MAX_EVENTS, PAUSE_AFTER };
