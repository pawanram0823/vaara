"use strict";
// 18 Dec 2026. Pawan: "send me a notification". A test of the holiday-dates message that reaches ONLY the phone
// that asks for it: the page posts this phone's own push address, and the message goes to the subscription
// stored for that same address, and only if that phone has turned on class reminders. Nobody else can be reached
// from here. Labelled TEST, records nothing, so the real send (parent-broadcast &msg=holidays) is unaffected.
// Stops working after 23 Dec.
const crypto = require("crypto");
const { getStore } = require("@netlify/blobs");
const webpush = require("web-push");
const { overLimit, TOO_MANY } = require("./_rate-limit");
const { HOLIDAYS } = require("./parent-broadcast.js");

const UNTIL = Date.parse("2026-12-24T00:00:00+05:30");
const json = (code, o) => ({ statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(o) });

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Use the button on the page." });
  if (Date.now() >= UNTIL) return json(410, { error: "This test has ended." });
  let body; try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad request." }); }
  const endpoint = body && typeof body.endpoint === "string" ? body.endpoint : "";
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000) return json(400, { error: "no_sub" });
  if (await overLimit(event, "holidaytest", 5, 60 * 60 * 1000)) return TOO_MANY;
  const key = "anon-" + crypto.createHash("sha256").update(endpoint).digest("hex").slice(0, 24);
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const prefs = await getStore({ name: "vaara-parent-reminders", ...opts }).get(key, { type: "json" });
  if (!prefs) return json(404, { error: "no_reminders" });
  const sub = await getStore({ name: "vaara-push-subscriptions", ...opts }).get(key, { type: "json" });
  if (!sub || !sub.subscription || sub.subscription.endpoint !== endpoint) return json(404, { error: "no_reminders" });
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return json(500, { error: "not_configured" });
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com", process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  try {
    await webpush.sendNotification(sub.subscription, JSON.stringify({ title: "TEST: " + HOLIDAYS.title, body: HOLIDAYS.body, url: "https://getvaara.com/parentplanner" }));
  } catch (e) { return json(502, { error: "push_failed", code: (e && e.statusCode) || 0 }); }
  return json(200, { ok: true, title: "TEST: " + HOLIDAYS.title, body: HOLIDAYS.body });
};
