// Admin-only. Sends a real push notification to everyone who has ever
// granted permission (or one person, by email), via the subscriptions
// push-subscribe.js stored. This is a manual trigger, not a cron job — you
// call it when you actually want to nudge people back, e.g. "come back and
// plan next week." A scheduled version can be added later once there's a
// clear cadence worth automating; premature automation here just means
// notifications nobody asked for at a time nobody chose.
//
// USAGE (visited directly by Pawan, or called from admin.js later):
//   POST /.netlify/functions/send-push?key=ADMIN_KEY
//   body: { "title": "...", "body": "...", "url": "https://vaaram.netlify.app", "email": "optional, sends to just this person" }
const { getStore } = require("@netlify/blobs");
const webpush = require("web-push");

exports.handler = async (event) => {
  const key = (event.queryStringParameters || {}).key;
  if (!key || key !== process.env.ADMIN_KEY) {
    return { statusCode: 401, body: "Unauthorized" };
  }
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method not allowed" };
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    return { statusCode: 500, body: "VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not configured as Netlify env vars" };
  }
  let payload;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch (e) {
    return { statusCode: 400, body: "Invalid JSON" };
  }
  const { title, body: msgBody, url, email } = payload;
  if (!title || !msgBody) {
    return { statusCode: 400, body: "title and body are required" };
  }

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );

  const store = getStore({
    name: "vaara-push-subscriptions",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });

  const notifPayload = JSON.stringify({
    title,
    body: msgBody,
    url: url || "https://vaaram.netlify.app",
  });

  const results = { sent: 0, failed: 0, expired: 0, details: [] };
  const { blobs } = await store.list({ prefix: email ? `email-${email.trim().toLowerCase()}` : "" });

  for (const b of blobs) {
    const record = await store.get(b.key, { type: "json" });
    if (!record || !record.subscription) continue;
    try {
      await webpush.sendNotification(record.subscription, notifPayload);
      results.sent++;
    } catch (err) {
      // 410 Gone / 404 means the browser unsubscribed or the subscription
      // expired — clean it up rather than retrying it forever.
      if (err.statusCode === 410 || err.statusCode === 404) {
        await store.delete(b.key);
        results.expired++;
      } else {
        results.failed++;
        results.details.push({ key: b.key, error: err.message });
      }
    }
  }

  return { statusCode: 200, body: JSON.stringify(results) };
};
