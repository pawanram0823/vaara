// Simple funnel dashboard. Visit:
// https://vaaram.netlify.app/.netlify/functions/stats?key=YOUR_ADMIN_KEY
// Set ADMIN_KEY in Netlify: Site settings > Environment variables.
//
// Optional: add &days=N or &hours=N for a rolling "last N days/hours,
// ending now" window (e.g. &days=7 for the last week, &hours=48 for the
// last 48 hours) — shows total events and unique users (by email) for
// that window, in addition to the fixed "yesterday" card below. Without
// either param, only the yesterday/funnel/recent-activity sections show,
// same as before.
const { getStore } = require("@netlify/blobs");

// Kept in sync with index.html's OWNER_EMAILS and track.js's copy -- see
// track.js for why this is duplicated rather than shared.
const OWNER_EMAILS = ["pawanram0823@gmail.com"];
function isOwnerEvent(e) {
  const email = (e.email || "").toString().trim().toLowerCase();
  if (email && OWNER_EMAILS.includes(email)) return true;
  // ownerDevice is set client-side (see markThisDeviceAsOwnerIfRequested in
  // index.html) and doesn't depend on an email being attached -- catches
  // guest-flow testing (e.g. plan_generated) that happens before any
  // sign-in, which the email check above can't see since profile.email
  // simply doesn't exist yet at that point.
  return e.ownerDevice === true || e.ownerDevice === "true";
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

exports.handler = async function (event, context) {
  const key = (event.queryStringParameters || {}).key;
  const ADMIN_KEY = process.env.ADMIN_KEY;
  if (!ADMIN_KEY || key !== ADMIN_KEY) {
    return { statusCode: 403, body: "Forbidden. Add ?key=YOUR_ADMIN_KEY (set in Netlify env vars)." };
  }

  const store = getStore({
    name: "vaara-events",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });
  const counters = (await store.get("counters", { type: "json" })) || {};
  // Own testing has been inflating these all-time counts. track.js now
  // tracks owner-only counts separately going forward (owner-counters) --
  // subtracting them here gives an accurate number from here on, but
  // can't retroactively correct however much of the existing total came
  // from the owner before this fix shipped, since no per-email breakdown
  // was ever kept for these running counters (unlike the sections above,
  // which read real per-event data and are fully corrected, past and
  // future).
  const ownerCounters = (await store.get("owner-counters", { type: "json" })) || {};
  function ownerAdjusted(key) {
    return Math.max(0, (counters[key] || 0) - (ownerCounters[key] || 0));
  }
  const days = (await store.get("day-index", { type: "json" })) || [];
  // All-time list for the live HTML dashboard below (small dataset by
  // nature -- pilot applications, not daily event volume -- so no
  // day-bucketing or pruning needed the way the main event log has).
  const conciergeApplicationsAll = (await store.get("concierge-applications", { type: "json" })) || [];

  // "Yesterday" means yesterday in India time (IST, UTC+5:30) — not UTC,
  // since that's what Pawan actually means by it. Events are stored bucketed
  // by their UTC calendar day, which doesn't line up with IST day boundaries,
  // so we compute the real IST-yesterday window as UTC instants and filter
  // by each event's actual timestamp, rather than trusting the UTC bucket
  // alone (which could include a few hours of the wrong IST day, or miss
  // a few hours of the right one).
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const nowUTC = new Date();
  const nowIST = new Date(nowUTC.getTime() + IST_OFFSET_MS);
  const istTodayMidnight = new Date(Date.UTC(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), nowIST.getUTCDate()));
  const istYesterdayStartUTC = new Date(istTodayMidnight.getTime() - 24 * 60 * 60 * 1000 - IST_OFFSET_MS);
  const istYesterdayEndUTC = new Date(istTodayMidnight.getTime() - IST_OFFSET_MS);
  const istYesterdayLabel = new Date(istYesterdayStartUTC.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

  // Fetch every UTC day-bucket that could possibly overlap this IST window
  // (usually 2 UTC dates, sometimes touches a 3rd near midnight edge cases).
  const bucketsToCheck = new Set();
  for (let t = istYesterdayStartUTC.getTime(); t <= istYesterdayEndUTC.getTime(); t += 6 * 60 * 60 * 1000) {
    bucketsToCheck.add(new Date(t).toISOString().slice(0, 10));
  }
  let yesterdayEvents = [];
  for (const day of bucketsToCheck) {
    const dayEvents = (await store.get(`events-${day}`, { type: "json" })) || [];
    yesterdayEvents = yesterdayEvents.concat(dayEvents.filter(e => {
      const t = new Date(e.ts).getTime();
      return t >= istYesterdayStartUTC.getTime() && t < istYesterdayEndUTC.getTime();
    }));
  }
  // Own testing was inflating these numbers -- filtered out here since
  // real per-event email data exists for this bounded window, unlike the
  // all-time funnel counters below (see owner-counters handling there).
  yesterdayEvents = yesterdayEvents.filter(e => !isOwnerEvent(e));
  yesterdayEvents.sort((a, b) => (a.ts < b.ts ? 1 : -1));
  const yesterdayCounts = {};
  for (const e of yesterdayEvents) yesterdayCounts[e.event] = (yesterdayCounts[e.event] || 0) + 1;

  // Optional rolling window: &days=N or &hours=N, ending now (not a
  // calendar-day bucket like "yesterday" above). Used for things like
  // "how many people were active in the last 48 hours / last week."
  const q = event.queryStringParameters || {};
  let rangeHours = null;
  if (q.hours && isFinite(parseFloat(q.hours)) && parseFloat(q.hours) > 0) {
    rangeHours = parseFloat(q.hours);
  } else if (q.days && isFinite(parseFloat(q.days)) && parseFloat(q.days) > 0) {
    rangeHours = parseFloat(q.days) * 24;
  }

  let customRange = null;
  if (rangeHours) {
    const rangeEndMs = nowUTC.getTime();
    const rangeStartMs = rangeEndMs - rangeHours * 60 * 60 * 1000;
    // Day buckets are keyed by the UTC calendar day of each event's
    // timestamp, so fetch every bucket whose day could overlap the
    // window (one day of buffer on each side for safety), from the
    // full day-index — not just the last-14 slice used below, since a
    // requested range can be longer than that.
    const bufferedStart = new Date(rangeStartMs - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const bucketsForRange = days.filter(d => d >= bufferedStart);
    let rangeEvents = [];
    for (const day of bucketsForRange) {
      const dayEvents = (await store.get(`events-${day}`, { type: "json" })) || [];
      rangeEvents = rangeEvents.concat(dayEvents.filter(e => {
        const t = new Date(e.ts).getTime();
        return t >= rangeStartMs && t <= rangeEndMs;
      }));
    }
    rangeEvents = rangeEvents.filter(e => !isOwnerEvent(e));
    const rangeCounts = {};
    const uniqueEmails = new Set();
    for (const e of rangeEvents) {
      rangeCounts[e.event] = (rangeCounts[e.event] || 0) + 1;
      if (e.email) uniqueEmails.add(String(e.email).trim().toLowerCase());
    }
    const label = rangeHours % 24 === 0
      ? `${rangeHours / 24} day${rangeHours / 24 === 1 ? "" : "s"}`
      : `${rangeHours} hours`;
    customRange = { label, totalEvents: rangeEvents.length, uniqueUsers: uniqueEmails.size, counts: rangeCounts };
  }

  // Pull last 14 days of raw events for the "recent activity" list
  const recentDays = days.slice(-14);
  let allEvents = [];
  for (const day of recentDays) {
    const dayEvents = (await store.get(`events-${day}`, { type: "json" })) || [];
    allEvents = allEvents.concat(dayEvents);
  }
  allEvents = allEvents.filter(e => !isOwnerEvent(e));
  allEvents.sort((a, b) => (a.ts < b.ts ? 1 : -1)); // newest first

  // ═══ DAILY DIGEST MODE ═══
  // A clean, structured summary for the once-daily email report -- logins,
  // plans generated, feature usage, and real user-facing issues. Separate
  // from the HTML page below (which is for you clicking around manually);
  // this is meant to be fetched by a script and turned into an email body.
  if (q.format === "digest") {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const last24h = allEvents.filter(e => e.ts >= cutoff);

    // Concierge pilot applications -- stored separately from the day-bucketed
    // event log (one growing list, not bucketed by day, since applications
    // are rare enough that this never needs pruning the way daily events do).
    // Surfaced in the digest so an application is seen the same day it comes
    // in, without a separate place to remember to check.
    const conciergeApplications = (await store.get("concierge-applications", { type: "json" })) || [];
    const conciergeLast24h = conciergeApplications.filter(a => a.ts >= cutoff);

    const LOGIN_EVENTS = ["app_opened", "app_reopened", "google_signup_new", "restored_by_google", "restored_by_email"];
    const ERROR_EVENTS = ["js_error", "onboarding_storage_failed", "recipe_lookup_failed",
      "surprise_me_failed", "surprise_photo_failed", "cook_voice_failed", "voice_input_failed",
      "payment_failed"]; // added so a real failed payment surfaces in the daily digest, not just silently logged

    const logins = last24h.filter(e => LOGIN_EVENTS.includes(e.event)).length;
    const plansGenerated = last24h.filter(e => e.event === "plan_generated").length;

    const featureCounts = {};
    for (const e of last24h) {
      if (LOGIN_EVENTS.includes(e.event) || e.event === "plan_generated") continue;
      featureCounts[e.event] = (featureCounts[e.event] || 0) + 1;
    }

    // Real user-facing errors -- things the digest should treat as "went
    // wrong" and lead the reader toward a fix. Kept narrow on purpose: a
    // city/timezone mismatch is NOT an error (it fires cleanly for anyone
    // traveling, testing from a different geography, or on a VPN), so it
    // has its own bucket below. Previously lumping the two together made
    // the "Issues real users hit" count noisy and misleading -- a single
    // trial run from abroad could flood the day with 6-9 identical
    // "city/timezone mismatch" entries that weren't errors at all.
    const issues = last24h
      .filter(e => ERROR_EVENTS.includes(e.event))
      .map(e => ({
        time: e.ts,
        type: e.event,
        detail: e.message || e.screen || null,
      }));

    // Data-quality signal, kept visible but out of the errors bucket.
    // Stored city implies India (default "bangalore" or one of the listed
    // Indian cities) while the device timezone says otherwise. Real user
    // traveling, a trial run from abroad, or someone who never touched the
    // city selector -- all worth seeing, none of them a bug to fix.
    const locationMismatches = last24h
      .filter(e => e.locationMismatch)
      .map(e => ({
        time: e.ts,
        type: e.event,
        city: e.city || null,
        timezone: e.timezone || null,
      }));

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        period: "last 24 hours",
        generatedAt: new Date().toISOString(),
        logins,
        plansGenerated,
        featureUsage: featureCounts,
        issueCount: issues.length,
        issues,
        locationMismatchCount: locationMismatches.length,
        locationMismatches,
        conciergeApplicationCount: conciergeLast24h.length,
        conciergeApplications: conciergeLast24h,
      }),
    };
  }

  const funnel = {
    "1. Onboarding completed / trial started": ownerAdjusted("signup"),
    "2. Hit the paywall (trial ended)": ownerAdjusted("paywall_hit"),
    "3. Clicked to pay (intent)": ownerAdjusted("subscribe_intent"),
    "4. Reopened the app (returning users)": ownerAdjusted("app_reopened"),
    "5. Restored plan by email (new device, pre-Google)": ownerAdjusted("restored_by_email"),
    "6. Restored plan via Google sign-in (new device)": ownerAdjusted("restored_by_google"),
    "7. New signup via Google (no prior profile found)": ownerAdjusted("google_signup_new"),
    "8. Existing users who added email retroactively": ownerAdjusted("email_added_retroactively"),
    "9. Share button tapped (existing user inviting someone)": ownerAdjusted("share_tapped"),
  };

  // Generic detail extraction -- previously this only ever checked e.plan
  // and e.featureName, so any new event type with different field names
  // (errorType, detail, promptGiven, matchedWord, etc.) silently showed an
  // empty Detail column no matter how much data the client actually sent.
  // Found this the hard way: js_error and surprise_me_failed events were
  // firing correctly with real diagnostic data attached, but that data was
  // invisible on this page, making them useless for the exact debugging
  // they were built for. Now shows whatever extra fields exist on any
  // event, so a new event type never needs a matching manual patch here.
  const KNOWN_COLUMNS = new Set(["ts", "event", "email", "city", "isUS", "deviceType"]);
  function detailFor(e) {
    if (e.plan) return e.plan;
    if (e.featureName) return e.featureName;
    const extras = Object.keys(e).filter(k => !KNOWN_COLUMNS.has(k) && e[k] !== undefined && e[k] !== null && e[k] !== "");
    if (!extras.length) return "";
    return extras.map(k => `${k}: ${String(e[k]).slice(0, 100)}`).join(" | ");
  }

  const rows = allEvents.slice(0, 100).map(e =>
    `<tr><td>${escapeHtml(e.ts)}</td><td>${escapeHtml(e.event)}</td><td>${escapeHtml(e.email)}</td><td>${escapeHtml(e.city)}${e.locationMismatch ? ' <span title="City is likely just the untouched default -- timezone suggests they are not actually in India">⚠️</span>' : ''}</td><td>${escapeHtml(detailFor(e))}</td><td>${e.isUS ? "US" : "IN"}</td><td>${escapeHtml(e.deviceType || "")}</td></tr>`
  ).join("");

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
  <meta http-equiv="refresh" content="20">
  <title>Vaara — Funnel Stats (Live)</title>
  <style>
    body{font-family:-apple-system,sans-serif;max-width:800px;margin:40px auto;padding:0 20px;color:#1C1917}
    h1{font-size:22px} h2{font-size:16px;margin-top:32px;color:#57534E}
    table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}
    td,th{padding:6px 10px;border-bottom:1px solid #E7E5E4;text-align:left}
    .big{font-size:28px;font-weight:800;color:#C2410C}
    .card{background:#FAFAF8;border:1px solid #E7E5E4;border-radius:10px;padding:16px;margin-bottom:10px}
    .live-badge{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:#166534;background:#DCFCE7;padding:4px 10px;border-radius:20px;margin-left:10px}
    .live-dot{width:7px;height:7px;border-radius:50%;background:#166534;animation:pulse 1.5s infinite}
    @keyframes pulse{0%,100%{opacity:1}50%{opacity:0.3}}
  </style></head><body>
  <h1>🥘 Vaara — Funnel Stats <span class="live-badge"><span class="live-dot"></span>Live — refreshes every 20s</span></h1>
  <p style="color:#78716C;font-size:13px">All-time counts. Recent activity shows last 14 days, most recent first. Last loaded: ${new Date().toLocaleTimeString()}.</p>

  <h2>Yesterday (${istYesterdayLabel}, India time)</h2>
  <div class="card">
    <div style="font-size:13px;color:#78716C;margin-bottom:6px">Total events yesterday</div>
    <div class="big">${yesterdayEvents.length}</div>
    ${Object.keys(yesterdayCounts).length ? `<div style="margin-top:10px;font-size:13px">${Object.entries(yesterdayCounts).map(([evt, c]) => `<div style="display:flex;justify-content:space-between;padding:3px 0;border-top:1px solid #E7E5E4">${escapeHtml(evt)}<b>${c}</b></div>`).join("")}</div>` : `<div style="color:#A8A29E;font-size:13px;margin-top:6px">No activity yesterday</div>`}
  </div>

  ${customRange ? `
  <h2>Last ${customRange.label} (rolling window ending now)</h2>
  <div class="card">
    <div style="display:flex;gap:28px;flex-wrap:wrap">
      <div><div style="font-size:13px;color:#78716C">Total events</div><div class="big">${customRange.totalEvents}</div></div>
      <div><div style="font-size:13px;color:#78716C">Unique users active (by email)</div><div class="big">${customRange.uniqueUsers}</div></div>
    </div>
    <div style="font-size:11px;color:#A8A29E;margin-top:8px">Counts anyone with an email on at least one event in this window as active — undercounts anyone active before they'd entered an email.</div>
    ${Object.keys(customRange.counts).length ? `<div style="margin-top:10px;font-size:13px">${Object.entries(customRange.counts).map(([evt, c]) => `<div style="display:flex;justify-content:space-between;padding:3px 0;border-top:1px solid #E7E5E4">${escapeHtml(evt)}<b>${c}</b></div>`).join("")}</div>` : `<div style="color:#A8A29E;font-size:13px;margin-top:6px">No activity in this window</div>`}
  </div>
  ` : ""}

  <h2>🎯 Concierge pilot applications (${conciergeApplicationsAll.length} total, all-time)</h2>
  <div class="card">
    ${conciergeApplicationsAll.length ? `<table><tr><th>Time</th><th>Name</th><th>Phone</th><th>City</th><th>Household</th><th>Diet</th><th>Cook WhatsApp</th><th>Biggest pain</th></tr>${conciergeApplicationsAll.slice().reverse().map(a => `<tr><td>${escapeHtml(a.ts)}</td><td>${escapeHtml(a.name)}</td><td>${escapeHtml(a.phone)}</td><td>${escapeHtml(a.city)}</td><td>${escapeHtml(a.householdSize)}</td><td>${escapeHtml(a.diet)}</td><td>${escapeHtml(a.cookWhatsapp)}</td><td>${escapeHtml(a.biggestPain)}</td></tr>`).join("")}</table>` : `<div style="color:#A8A29E;font-size:13px">No applications yet.</div>`}
  </div>

  ${Object.entries(funnel).map(([label, count]) => `<div class="card">${label}<div class="big">${count}</div></div>`).join("")}
  <h2>Recent activity (last ${Math.min(allEvents.length, 100)} events)</h2>
  <table><tr><th>Time</th><th>Event</th><th>Email</th><th>City</th><th>Detail</th><th>Region</th><th>Device</th></tr>${rows}</table>
  </body></html>`;

  return { statusCode: 200, headers: { "Content-Type": "text/html" }, body: html };
};
