// Scheduled Netlify function -- runs daily (see netlify.toml for the cron)
// and texts each opted-in pilot user their already-synced plan for today.
// Deliberately does NOT generate anything itself: if a user hasn't opened
// the app yet today, their planText/planDate won't match today's date and
// they're skipped rather than sent something stale or fabricated.
//
// UNVERIFIED end-to-end (no Kapso account/credentials exist yet). Syntax
// and the pilot-store read path can be checked now; the actual send can
// only be proven once KAPSO_API_KEY / KAPSO_PHONE_NUMBER_ID are real.
const { sendText } = require("./_kapso");
const { listPilotUsers } = require("./_whatsapp-pilot-store");

exports.handler = async function () {
  if (process.env.WHATSAPP_KILL_SWITCH === "1") {
    console.log("WhatsApp kill switch is on -- skipping daily send entirely.");
    return { statusCode: 200, body: "kill switch on" };
  }

  const today = new Date().toISOString().slice(0, 10);
  const users = await listPilotUsers();
  const results = { sent: 0, skippedStale: 0, skippedOptedOut: 0, failed: 0 };

  for (const user of users) {
    if (user.optedOut) { results.skippedOptedOut++; continue; }
    if (!user.planText || user.planDate !== today) { results.skippedStale++; continue; }
    try {
      await sendText(user.phone, `Good morning! Here's today's plan:\n\n${user.planText}\n\n(Reply STOP anytime to opt out.)`);
      results.sent++;
    } catch (err) {
      console.error(`Failed to send to ${user.phone}:`, err.message);
      results.failed++;
    }
  }

  console.log("WhatsApp daily send results:", JSON.stringify(results));
  return { statusCode: 200, body: JSON.stringify(results) };
};
