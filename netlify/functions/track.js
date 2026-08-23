// Durable funnel tracker, backed by Netlify Blobs (persists indefinitely,
// unlike function logs which expire in 24hrs-7days).
// Records one event per call, plus keeps a running per-event-type counter
// so the stats function doesn't have to re-read every event every time.
const { getStore } = require("@netlify/blobs");

exports.handler = async function (event, context) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const allowedOrigins = ["https://vaaram.netlify.app"];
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

  const {
    event: eventName, city, selfReportedRegion, timezone, timestamp,
    tncConsent, plan, featureName, isUS, email, phone,
  } = body;

  const safeEvent = (eventName || "unknown").toString().slice(0, 60);
  const ts = timestamp || new Date().toISOString();

  // Always log for quick tailing in Netlify's live log viewer too
  console.log(JSON.stringify({ type: "vaara_event", event: safeEvent, city, selfReportedRegion, timezone, ts }));

  try {
    const store = getStore({
      name: "vaara-events",
      siteID: process.env.NETLIFY_SITE_ID,
      token: process.env.NETLIFY_TOKEN,
    });

    // 1) Append the raw event to a day-bucketed list (so the store doesn't
    //    grow one giant unbounded key forever)
    const day = ts.slice(0, 10); // YYYY-MM-DD
    const dayKey = `events-${day}`;
    const existing = (await store.get(dayKey, { type: "json" })) || [];
    existing.push({
      event: safeEvent, city: city || null, selfReportedRegion: selfReportedRegion || null,
      timezone: timezone || null, plan: plan || null, featureName: featureName || null,
      isUS: !!isUS, tncConsent: tncConsent || null, email: email || null, phone: phone || null, ts,
    });
    await store.setJSON(dayKey, existing);

    // 2) Bump a simple all-time counter per event type, for fast summaries
    const counters = (await store.get("counters", { type: "json" })) || {};
    counters[safeEvent] = (counters[safeEvent] || 0) + 1;
    await store.setJSON("counters", counters);

    // 3) Keep a running index of which day-buckets exist, so stats.js
    //    knows what to fetch without listing (listing blobs is slower)
    const days = (await store.get("day-index", { type: "json" })) || [];
    if (!days.includes(day)) {
      days.push(day);
      await store.setJSON("day-index", days);
    }
  } catch (e) {
    // Never let storage failure break the app experience
    console.log("track storage error:", e.message);
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
