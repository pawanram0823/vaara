// Shared helper for talking to Kapso's WhatsApp Cloud API proxy.
// Deliberately plain fetch, not the @kapso/whatsapp-cloud-api SDK -- this repo
// deploys by drag-and-drop to Netlify (see ARCHITECTURE.md / memory), so a new
// npm dependency means remembering to vendor node_modules correctly every
// time. Every other function in this folder already talks to external APIs
// (Google, Razorpay, Sarvam) with plain fetch -- same pattern here.
const KAPSO_BASE = "https://api.kapso.ai/meta/whatsapp/v24.0";

function requireEnv() {
  const apiKey = process.env.KAPSO_API_KEY;
  const phoneNumberId = process.env.KAPSO_PHONE_NUMBER_ID;
  if (!apiKey || !phoneNumberId) {
    throw new Error(
      "KAPSO_API_KEY and/or KAPSO_PHONE_NUMBER_ID is not set as a Netlify env var. " +
      "Both come from `kapso setup` / the Kapso dashboard after connecting a WhatsApp number."
    );
  }
  return { apiKey, phoneNumberId };
}

// Sends a plain text WhatsApp message. `to` is the recipient's WhatsApp ID
// (their phone number, digits only, country code, no leading +) e.g. "919876543210".
async function sendText(to, body) {
  const { apiKey, phoneNumberId } = requireEnv();
  const res = await fetch(`${KAPSO_BASE}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": apiKey,
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Kapso send failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

module.exports = { sendText, requireEnv };
