// Scheduled Netlify function: one afternoon nudge a day to everyone who has
// turned on notifications (via the "Remind me" menu item, see
// requestPushPermission() in index.html). Runs from netlify.toml.
//
// This is a deliberately small test of one idea: does being reminded, without
// having to open the app first, change what happens at dinner time? The
// message is generic on purpose. It does NOT know today's plan (plans live on
// the device, not the server), so it must never claim to. If the nudge proves
// useful, the next step is storing the plan server-side, not making this
// message cleverer.
//
// Safety rails:
//   - PUSH_DAILY_KILL_SWITCH=1 in Netlify env stops it instantly, no deploy.
//   - At most one send per calendar day (IST), even if Netlify retries.
//   - Dead subscriptions (410/404) are deleted, same as send-push.js.
//   - Does nothing if VAPID keys are missing.
const { getStore } = require("@netlify/blobs");
const webpush = require("web-push");

// Short, plain, no em dashes. Rotated by day so it doesn't read like a robot.
const MESSAGES = [
  "What's for dinner tonight? Your plan is one tap away.",
  "Tonight's dinner, sorted in a minute. Tap to see your plan.",
  "Before the 5pm panic: tap to pick tonight's meal.",
  "Cook asking what to make? Open Vaara and send the message.",
  "Tomorrow is easier if you plan tonight. Tap to look at your week.",
];

// IST calendar date (YYYY-MM-DD) for a given Date. IST is UTC+5:30, no DST.
function istDateString(now) {
  return new Date(now.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// Day number since epoch in IST, used to rotate messages deterministically.
function pickMessage(now) {
  const dayNumber = Math.floor((now.getTime() + 5.5 * 60 * 60 * 1000) / 86400000);
  return MESSAGES[dayNumber % MESSAGES.length];
}

// True when we have already sent for this IST day.
function alreadySentToday(lastSentDate, now) {
  return lastSentDate === istDateString(now);
}

exports.handler = async function () {
  if (process.env.PUSH_DAILY_KILL_SWITCH === "1") {
    console.log("Daily push kill switch is on -- skipping.");
    return { statusCode: 200, body: "kill switch on" };
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    console.error("Daily push: VAPID keys not configured, nothing sent.");
    return { statusCode: 500, body: "VAPID keys missing" };
  }

  const now = new Date();
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const metaStore = getStore({ name: "vaara-push-meta", ...opts });
  const subStore = getStore({ name: "vaara-push-subscriptions", ...opts });

  const last = await metaStore.get("last-daily-send", { type: "json" });
  if (alreadySentToday(last && last.date, now)) {
    console.log("Daily push already sent today -- skipping.");
    return { statusCode: 200, body: "already sent today" };
  }

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );

  const payload = JSON.stringify({
    title: "Vaara",
    body: pickMessage(now),
    url: "https://getvaara.com",
  });

  const results = { sent: 0, failed: 0, expired: 0 };
  const { blobs } = await subStore.list();
  for (const b of blobs) {
    const record = await subStore.get(b.key, { type: "json" });
    if (!record || !record.subscription) continue;
    try {
      await webpush.sendNotification(record.subscription, payload);
      results.sent++;
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        await subStore.delete(b.key);
        results.expired++;
      } else {
        console.error(`Daily push failed for ${b.key}:`, err.message);
        results.failed++;
      }
    }
  }

  // Record the day even if some sends failed, so a retry never double-sends
  // to the ones that succeeded.
  await metaStore.setJSON("last-daily-send", { date: istDateString(now), ...results });
  console.log("Daily push results:", JSON.stringify(results));
  return { statusCode: 200, body: JSON.stringify(results) };
};

exports.MESSAGES = MESSAGES;
exports.istDateString = istDateString;
exports.pickMessage = pickMessage;
exports.alreadySentToday = alreadySentToday;
