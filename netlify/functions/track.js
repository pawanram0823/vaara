// Durable funnel tracker, backed by Netlify Blobs (persists indefinitely,
// unlike function logs which expire in 24hrs-7days).
// Records one event per call, plus keeps a running per-event-type counter
// so the stats function doesn't have to re-read every event every time.
const { getStore } = require("@netlify/blobs");

// Kept in sync with index.html's OWNER_EMAILS (used there for feature
// gating, not stats -- two separate files, no shared import between a
// client-side script and a serverless function, so this is duplicated
// deliberately rather than silently drifting out of sync unnoticed.
const OWNER_EMAILS = ["pawanram0823@gmail.com"];

exports.handler = async function (event, context) {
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

  const safeEvent = (body.event || "unknown").toString().slice(0, 60);
  const ts = body.timestamp || new Date().toISOString();

  // Always log for quick tailing in Netlify's live log viewer too
  console.log(JSON.stringify({ type: "vaara_event", event: safeEvent, city: body.city, timezone: body.timezone, ts }));

  try {
    const store = getStore({
      name: "vaara-events",
      siteID: process.env.NETLIFY_SITE_ID,
      token: process.env.NETLIFY_TOKEN,
    });

    // Store the full event body generically instead of a fixed field
    // whitelist -- found the hard way, mid-debugging-session: every
    // diagnostic field added today (errorType, detail, promptGiven,
    // message, screen, step, via, hasEmail, matchedWord...) was being
    // silently dropped here, because this only ever stored a fixed known
    // set of fields (city, plan, featureName, isUS, email, phone, etc.).
    // stats.js's Detail column was already fixed to show any extra field
    // generically; this is the matching fix on the storage side, without
    // which that fix could never have shown anything new anyway.
    // Per-field size cap (500 chars) stops one long raw AI response or
    // stack trace from making a day's event blob grow unbounded.
    const record = { event: safeEvent, ts };
    for (const [k, v] of Object.entries(body)) {
      if (k === "event" || k === "timestamp") continue; // already normalized above
      if (v === undefined || v === null || v === "") continue;
      record[k] = typeof v === "string" ? v.slice(0, 500) : v;
    }

    // 1) Append the raw event to a day-bucketed list (so the store doesn't
    //    grow one giant unbounded key forever)
    const day = ts.slice(0, 10); // YYYY-MM-DD
    const dayKey = `events-${day}`;
    const existing = (await store.get(dayKey, { type: "json" })) || [];
    existing.push(record);
    await store.setJSON(dayKey, existing);

    // 2) Bump a simple all-time counter per event type, for fast summaries
    const counters = (await store.get("counters", { type: "json" })) || {};
    counters[safeEvent] = (counters[safeEvent] || 0) + 1;
    await store.setJSON("counters", counters);

    // 2b) Also track owner-only counts separately -- own testing was
    // inflating the funnel numbers, making them misleading. Can't
    // retroactively know how much of the existing "counters" total came
    // from the owner (no per-email breakdown was ever kept there), but
    // from this point on, stats.js can subtract ownerCounters from
    // counters to show a clean going-forward number. The raw per-day event
    // log below still records owner events too (kept for real debugging
    // visibility), but stats.js filters those out of the actual displayed
    // views, since real historical per-event data does exist there.
    // ownerDevice (set client-side once, independent of email) catches
    // guest-flow testing before any sign-in -- the email check alone can't
    // see events from before profile.email exists.
    const emailNorm = (record.email || "").toString().trim().toLowerCase();
    const isOwner = (emailNorm && OWNER_EMAILS.includes(emailNorm)) || record.ownerDevice === true;
    if (isOwner) {
      const ownerCounters = (await store.get("owner-counters", { type: "json" })) || {};
      ownerCounters[safeEvent] = (ownerCounters[safeEvent] || 0) + 1;
      await store.setJSON("owner-counters", ownerCounters);
    }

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
