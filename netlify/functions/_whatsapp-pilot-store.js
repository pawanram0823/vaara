// Shared store for the WhatsApp pilot -- same @netlify/blobs pattern as
// profile.js and household-memory.js, just a separate store so a bug here
// can't touch real profile data. Deliberately NOT open to the public: only
// phone numbers Pawan has explicitly added (via the admin add script, see
// scripts/whatsapp-pilot-add.js) get replies or daily sends. Anyone else
// texting the number is silently ignored -- this is a scoped experiment
// with 5-10 known people, not a public WhatsApp bot.
const { getStore } = require("@netlify/blobs");

function normalizePhone(phone) {
  // Kapso/Meta send WhatsApp IDs as digits only, country code, no "+" --
  // normalize whatever format we get (a pasted "+91 98765 43210" from the
  // admin script, or a raw wa_id from the webhook) to that same shape so
  // lookups always hit.
  return (phone || "").replace(/[^\d]/g, "");
}

function store() {
  return getStore({
    name: "vaara-whatsapp-pilot",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });
}

async function getPilotUser(phone) {
  const key = normalizePhone(phone);
  if (!key) return null;
  return store().get(`user-${key}`, { type: "json" });
}

async function savePilotUser(phone, data) {
  const key = normalizePhone(phone);
  if (!key) throw new Error("Missing phone number");
  await store().setJSON(`user-${key}`, { ...data, phone: key });
}

async function listPilotUsers() {
  const { blobs } = await store().list({ prefix: "user-" });
  const users = await Promise.all(blobs.map(b => store().get(b.key, { type: "json" })));
  return users.filter(Boolean);
}

module.exports = { normalizePhone, getPilotUser, savePilotUser, listPilotUsers };
