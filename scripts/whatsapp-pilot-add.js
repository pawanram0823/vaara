#!/usr/bin/env node
// One-off admin script: add or remove someone from the 5-10 person WhatsApp
// pilot. Run locally (needs NETLIFY_SITE_ID / NETLIFY_TOKEN in your env,
// same as any other script that touches the live Blobs store).
//
// Usage:
//   node scripts/whatsapp-pilot-add.js add "+91 98765 43210" [email]
//   node scripts/whatsapp-pilot-add.js remove "+91 98765 43210"
//   node scripts/whatsapp-pilot-add.js list
const { getPilotUser, savePilotUser, listPilotUsers, normalizePhone } = require("../netlify/functions/_whatsapp-pilot-store");

async function main() {
  const [action, phoneArg, email] = process.argv.slice(2);

  if (action === "list") {
    const users = await listPilotUsers();
    if (users.length === 0) { console.log("No pilot users yet."); return; }
    users.forEach(u => {
      console.log(`${u.phone}  ${u.email || "(no email)"}  optedOut=${!!u.optedOut}  lastPlan=${u.planDate || "never"}`);
    });
    return;
  }

  if (action === "add") {
    if (!phoneArg) { console.error("Usage: node scripts/whatsapp-pilot-add.js add <phone> [email]"); process.exit(1); }
    const phone = normalizePhone(phoneArg);
    const existing = await getPilotUser(phone);
    await savePilotUser(phone, { ...(existing || {}), email: email || existing?.email || "", optedOut: false, addedAt: existing?.addedAt || new Date().toISOString() });
    console.log(`Added ${phone} to the WhatsApp pilot.`);
    return;
  }

  if (action === "remove") {
    if (!phoneArg) { console.error("Usage: node scripts/whatsapp-pilot-add.js remove <phone>"); process.exit(1); }
    const phone = normalizePhone(phoneArg);
    const existing = await getPilotUser(phone);
    if (!existing) { console.log(`${phone} was not in the pilot.`); return; }
    await savePilotUser(phone, { ...existing, optedOut: true, optedOutAt: new Date().toISOString() });
    console.log(`Removed ${phone} from the WhatsApp pilot (marked opted out, kept as a record).`);
    return;
  }

  console.error("Usage:\n  node scripts/whatsapp-pilot-add.js add <phone> [email]\n  node scripts/whatsapp-pilot-add.js remove <phone>\n  node scripts/whatsapp-pilot-add.js list");
  process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
