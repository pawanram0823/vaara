// Scheduled once an hour, on the hour India time (see netlify.toml). For each
// person who turned on "Remind me to send today's plan to my cook", sends ONE
// push at the first whole hour at or after their chosen time (7:00 goes at 7:00,
// 6:45 goes at 7:00) that says what's actually on today's plan. Tapping it opens
// Vaara on the Send to Cook tab, set to "Just today".
//
// It never sends a generic or stale message: if today's date isn't in the
// stored plan, that person is skipped.
//
// Stop instantly, no deploy: set PUSH_REMINDERS_KILL_SWITCH=1 on Netlify.
const { getStore } = require("@netlify/blobs");
const webpush = require("web-push");

const WINDOW_MIN = 60; // a reminder is due from its time until this many minutes later: one hourly run catches it

// IST has no DST, so a fixed offset is exact.
function istParts(now) {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const iso = ist.toISOString();
  return { date: iso.slice(0, 10), minutes: ist.getUTCHours() * 60 + ist.getUTCMinutes() };
}

function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
}

// Minutes since the chosen time, counted across midnight, so an 11:30 PM
// reminder still goes out at the midnight run instead of being skipped.
function minutesSince(start, minutes) {
  return (minutes - start + 1440) % 1440;
}

// Due when we're inside the hour that starts at the chosen time, and we
// haven't already sent today.
function isDue(record, now) {
  if (!record || !record.reminder) return false;
  const { date, minutes } = istParts(now);
  if (record.lastSentDate === date) return false;
  const start = timeToMinutes(record.reminder.time);
  return minutesSince(start, minutes) < WINDOW_MIN;
}

function short(s) {
  const t = String(s || "").trim();
  return t.length > 38 ? t.slice(0, 37) + "…" : t;
}

// Returns {title, body} for today's date, or null if today isn't planned.
function buildMessage(record, now) {
  const { date } = istParts(now);
  const day = (record.days || []).find((d) => d.date === date);
  if (!day) return null;
  // If the person approved a vegetable list for today, that is what the cook needs to hear.
  const veg = Array.isArray(day.veg) ? day.veg.filter((v) => typeof v === "string" && v) : [];
  if (veg.length) {
    return { title: "Veggies to cut today", body: veg.join(", ") + ". Tap to send to your cook." };
  }
  const parts = [];
  if (day.bfast) parts.push(`Breakfast: ${short(day.bfast)}`);
  if (day.lunch) parts.push(`Lunch: ${short(day.lunch)}`);
  if (day.dinner) parts.push(`Dinner: ${short(day.dinner)}`);
  if (!parts.length) return null;
  return {
    title: "Today's plan for your cook",
    body: parts.join(" · ") + ". Tap to send.",
  };
}

exports.handler = async function () {
  if (process.env.PUSH_REMINDERS_KILL_SWITCH === "1") {
    console.log("Reminder kill switch is on -- skipping.");
    return { statusCode: 200, body: "kill switch on" };
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    console.error("Reminders: VAPID keys not configured, nothing sent.");
    return { statusCode: 500, body: "VAPID keys missing" };
  }
  const now = new Date();
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const plans = getStore({ name: "vaara-push-plans", ...opts });
  const subs = getStore({ name: "vaara-push-subscriptions", ...opts });

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );

  const results = { checked: 0, sent: 0, skippedNoPlan: 0, failed: 0, expired: 0 };
  const { blobs } = await plans.list();
  for (const b of blobs) {
    const record = await plans.get(b.key, { type: "json" });
    if (!isDue(record, now)) continue;
    results.checked++;
    const msg = buildMessage(record, now);
    if (!msg) { results.skippedNoPlan++; continue; }
    const sub = await subs.get(b.key, { type: "json" });
    if (!sub || !sub.subscription) continue;
    try {
      await webpush.sendNotification(
        sub.subscription,
        JSON.stringify({ ...msg, url: "/?open=cook" /* a path: opens on the address the phone signed up on */ })
      );
      await plans.setJSON(b.key, { ...record, lastSentDate: istParts(now).date });
      results.sent++;
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        await subs.delete(b.key);
        await plans.delete(b.key);
        results.expired++;
      } else {
        console.error(`Reminder failed for ${b.key}:`, err.message);
        results.failed++;
      }
    }
  }
  console.log("Reminder results:", JSON.stringify(results));
  return { statusCode: 200, body: JSON.stringify(results) };
};

exports.istParts = istParts;
exports.isDue = isDue;
exports.buildMessage = buildMessage;
exports.WINDOW_MIN = WINDOW_MIN;
