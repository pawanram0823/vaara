// Vaara Concierge pilot intake -- captures applications for the premium
// "we run your kitchen, you don't lift a finger" tier. Deliberately NOT
// wired to any payment gateway yet: this pilot is being run manually
// (real conversations, real households, Pawan closing each one himself)
// while demand gets validated. Same storage pattern as track.js (Netlify
// Blobs, day-bucketed), so it rides the same infra rather than needing
// new plumbing. stats.js surfaces these in both the live dashboard and
// the daily digest email, so an application is seen the same day it
// comes in without Pawan having to remember to check a separate place.
const { getStore } = require("@netlify/blobs");

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const allowedOrigins = require("./_allowed-origins");
  const origin = event.headers.origin || event.headers.referer || "";
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o));
  if (!isAllowed) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }

  let body;
  try {
    body = JSON.parse(event.body);
  } catch (e) {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) };
  }

  const name = (body.name || "").toString().trim().slice(0, 100);
  const phone = (body.phone || "").toString().trim().slice(0, 30);
  if (!name || !phone) {
    return { statusCode: 400, body: JSON.stringify({ error: "Name and phone/WhatsApp number are required" }) };
  }

  const record = {
    ts: new Date().toISOString(),
    name,
    phone,
    city: (body.city || "").toString().trim().slice(0, 60),
    householdSize: (body.householdSize || "").toString().trim().slice(0, 20),
    diet: (body.diet || "").toString().trim().slice(0, 60),
    cookWhatsapp: (body.cookWhatsapp || "").toString().trim().slice(0, 30),
    biggestPain: (body.biggestPain || "").toString().trim().slice(0, 500),
    email: (body.email || "").toString().trim().slice(0, 100),
  };

  try {
    const store = getStore({
      name: "vaara-events",
      siteID: process.env.NETLIFY_SITE_ID,
      token: process.env.NETLIFY_TOKEN,
    });

    const key = "concierge-applications";
    const existing = (await store.get(key, { type: "json" })) || [];
    existing.push(record);
    await store.setJSON(key, existing);
  } catch (e) {
    // Never let storage failure break the applicant's experience -- but
    // this one matters more than a stray tracking event, so surface it
    // in the response rather than silently swallowing it like track.js
    // does (a lost pilot lead is a much bigger deal than a lost pageview).
    console.log("concierge-intake storage error:", e.message);
    return { statusCode: 500, body: JSON.stringify({ error: "storage_failed", detail: e.message }) };
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
