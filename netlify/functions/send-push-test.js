// TEMPORARY one-time test. Sends a single test push to one email, then never
// again (guarded by a blob marker). Remove this file and its netlify.toml
// entry right after the test.
const { getStore } = require("@netlify/blobs");
const webpush = require("web-push");

const TEST_EMAIL = "pawanram0823@gmail.com";

exports.handler = async function () {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    console.error("Push test: VAPID keys missing.");
    return { statusCode: 500, body: "VAPID keys missing" };
  }
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const meta = getStore({ name: "vaara-push-meta", ...opts });
  const subs = getStore({ name: "vaara-push-subscriptions", ...opts });

  if (await meta.get("one-time-test-done")) {
    return { statusCode: 200, body: "already ran" };
  }
  const record = await subs.get(`email-${TEST_EMAIL}`, { type: "json" });
  if (!record || !record.subscription) {
    console.log("Push test: no saved subscription for", TEST_EMAIL);
    await meta.set("one-time-test-done", "no-subscription");
    return { statusCode: 200, body: "no subscription saved for test email" };
  }
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
  try {
    await webpush.sendNotification(
      record.subscription,
      JSON.stringify({ title: "Vaara test", body: "If you see this, reminders work.", url: "https://getvaara.com" })
    );
    await meta.set("one-time-test-done", "sent");
    console.log("Push test: sent.");
    return { statusCode: 200, body: "sent" };
  } catch (err) {
    console.error("Push test failed:", err.statusCode, err.message);
    await meta.set("one-time-test-done", "failed-" + (err.statusCode || "err"));
    return { statusCode: 200, body: "failed " + (err.statusCode || err.message) };
  }
};
