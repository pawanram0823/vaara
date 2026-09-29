// Called from the PWA (client-side, index.html) whenever a pilot user's
// plan is generated or changed, so the WhatsApp side always has today's
// real plan to text out or reply with -- WITHOUT reimplementing
// generatePlan()'s diet/rotation/protein logic in Node. That logic lives
// in one place (index.html) and stays there; this endpoint just receives
// the already-computed text for the day.
//
// Deliberately a no-op for anyone not already a pilot user (see
// _whatsapp-pilot-store.js) -- this never silently enrolls someone into
// WhatsApp messages just because their browser called this endpoint.
const allowedOrigins = require("./_allowed-origins");
const { getPilotUser, savePilotUser } = require("./_whatsapp-pilot-store");

exports.handler = async function (event) {
  const origin = event.headers.origin || event.headers.referer || "";
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o));
  if (!isAllowed) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method not allowed" }) };
  }

  let body;
  try { body = JSON.parse(event.body); }
  catch (e) { return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) }; }

  const { phone, planText, planDate } = body;
  if (!phone || !planText || !planDate) {
    return { statusCode: 400, body: JSON.stringify({ error: "phone, planText, and planDate are required" }) };
  }

  const existing = await getPilotUser(phone);
  if (!existing) {
    // Not a pilot user -- accept the call quietly (don't leak pilot-list
    // membership to the client) but don't store anything.
    return { statusCode: 200, body: JSON.stringify({ ok: true }) };
  }

  await savePilotUser(phone, { ...existing, planText, planDate, planSyncedAt: new Date().toISOString() });
  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
