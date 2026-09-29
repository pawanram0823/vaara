// Receives incoming WhatsApp events from Kapso (whatsapp.message.received).
// Handles exactly two things, per the pilot's deliberately narrow scope
// (daily plan delivery + "what should I cook" queries only -- see
// /areas/vaara.md): a STOP-style opt-out, and a cook query that replies
// with today's synced plan. Anything else gets one gentle fallback line,
// not an attempt to be a general chatbot -- scope creep here is exactly
// how a 2-week experiment turns into an unbounded support inbox.
//
// UNVERIFIED AGAINST THE REAL KAPSO API as of writing this -- no Kapso
// account exists yet (see vaara-quality-gate skill's honesty floor). The
// payload shape below is my best reading of Kapso's public SKILL.md, not
// something tested against a real webhook delivery. The first real
// message through this WILL need `node scripts/test.js` (from the Kapso
// CLI) or a real text, checked against console.log output, before this
// can be called done. Logs the raw payload on every call for exactly
// that reason.
const { sendText } = require("./_kapso");
const { getPilotUser, savePilotUser } = require("./_whatsapp-pilot-store");

const STOP_WORDS = ["stop", "unsubscribe", "opt out", "optout"];
const COOK_HINTS = ["cook", "eat", "today", "plan", "khana", "menu"];

function extractIncoming(payload) {
  // Kapso's v2 payload wraps the underlying Meta message; be defensive
  // about exact nesting since this hasn't been tested against a real
  // delivery yet -- try the documented shape first, fall back to a raw
  // Meta-style webhook body if that's what actually arrives.
  const data = payload.data || payload;
  const from =
    data.from ||
    data?.message?.from ||
    data?.messages?.[0]?.from;
  const text =
    data?.message?.text?.body ||
    data?.text?.body ||
    data?.messages?.[0]?.text?.body;
  return { from, text };
}

exports.handler = async function (event) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method not allowed" };
  }

  // Shared-secret check -- this URL is public once registered with Kapso,
  // so anyone who finds it could otherwise POST fake messages. Set this
  // same value both as the WHATSAPP_WEBHOOK_SECRET Netlify env var and as
  // a `?secret=...` query param on the webhook URL given to Kapso.
  const expectedSecret = process.env.WHATSAPP_WEBHOOK_SECRET;
  const providedSecret = event.queryStringParameters && event.queryStringParameters.secret;
  if (expectedSecret && providedSecret !== expectedSecret) {
    return { statusCode: 403, body: "Forbidden" };
  }

  if (process.env.WHATSAPP_KILL_SWITCH === "1") {
    console.log("WhatsApp kill switch is on -- ignoring incoming message.");
    return { statusCode: 200, body: "ok" };
  }

  let payload;
  try { payload = JSON.parse(event.body); }
  catch (e) { return { statusCode: 400, body: "Invalid JSON" }; }

  console.log("Incoming Kapso webhook payload:", JSON.stringify(payload));

  const { from, text } = extractIncoming(payload);
  if (!from || !text) {
    // Not a message event we care about (delivery receipt, connection
    // event, etc.) -- acknowledge and ignore.
    return { statusCode: 200, body: "ok" };
  }

  const user = await getPilotUser(from);
  if (!user) {
    // Not one of the 5-10 pilot testers -- deliberately silent. See
    // _whatsapp-pilot-store.js for why this never auto-enrolls anyone.
    console.log(`Message from non-pilot number ${from} -- ignoring.`);
    return { statusCode: 200, body: "ok" };
  }

  const lower = text.trim().toLowerCase();

  try {
    if (STOP_WORDS.some(w => lower === w || lower.includes(w))) {
      await savePilotUser(from, { ...user, optedOut: true, optedOutAt: new Date().toISOString() });
      await sendText(from, "You're unsubscribed from Vaara's WhatsApp updates. No more messages will come through here -- the app itself is unaffected. Text START anytime to opt back in.");
      return { statusCode: 200, body: "ok" };
    }

    if (user.optedOut) {
      if (lower === "start") {
        await savePilotUser(from, { ...user, optedOut: false, optedOutAt: null });
        await sendText(from, "You're back in. I'll send today's plan when it's ready.");
      }
      // Opted out and it wasn't "start" -- stay silent, don't re-engage.
      return { statusCode: 200, body: "ok" };
    }

    const isCookQuery = COOK_HINTS.some(w => lower.includes(w)) || lower.length < 40;
    if (isCookQuery) {
      if (user.planText && user.planDate === new Date().toISOString().slice(0, 10)) {
        await sendText(from, user.planText);
      } else {
        await sendText(from, "Still don't have today's plan synced from the app yet -- open Vaara once today and I'll have it for you here after.");
      }
    }

    return { statusCode: 200, body: "ok" };
  } catch (err) {
    console.error("whatsapp-webhook error:", err.message);
    return { statusCode: 200, body: "ok" }; // ack to Kapso regardless, so it doesn't retry-storm
  }
};
