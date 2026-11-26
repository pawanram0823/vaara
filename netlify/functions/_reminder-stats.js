// Day counts of reminder pushes the scheduled engine sent or could not send, kept next to the page's usage counts.
// Stored under their own key per India day so they never overwrite the page's own day record.
const { getStore } = require("@netlify/blobs");

function istDay(d) { return new Date((d || new Date()).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); }
function store() {
  return getStore({ name: "vaara-meal-rota-stats", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
}
const cleanErr = t => String(t || "").replace(/[^\p{L}\p{N} .,'-]/gu, "").slice(0, 120);

async function addReminderCounts(c, lastError) {
  if (!c || !((c.sent || 0) + (c.failed || 0) + (c.expired || 0))) return;
  const st = store(), key = "reminders-" + istDay();
  const d = (await st.get(key, { type: "json" })) || { sent: 0, failed: 0, expired: 0 };
  d.sent += c.sent || 0; d.failed += c.failed || 0; d.expired += c.expired || 0;
  if (lastError) d.lastError = cleanErr(lastError);
  await st.setJSON(key, d);
}
async function readReminderCounts(day) {
  const d = (await store().get("reminders-" + day, { type: "json" })) || {};
  return { sent: d.sent || 0, failed: d.failed || 0, expired: d.expired || 0, lastError: d.lastError || "" };
}

module.exports = { addReminderCounts, readReminderCounts };
