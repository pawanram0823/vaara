// Admin-only. Sends a ONE-OFF test reminder to everyone who has set up parent
// planner reminders (i.e. has a record in vaara-parent-reminders) -- in
// practice, just whoever is testing. It does NOT broadcast to the whole
// subscription list, so it can't spam parents who merely turned notifications
// on. The body is built from each person's REAL next school date using the
// same engine the schedule uses, so it looks exactly like the real thing.
//
//   POST or GET /.netlify/functions/parent-reminder-test?key=ADMIN_KEY
const { getStore } = require("@netlify/blobs");
const webpush = require("web-push");
const engine = require("./parent-reminders.js"); // reuse istParts + buildReminders

exports.handler = async (event) => {
  const key = (event.queryStringParameters || {}).key;
  if (!key || key !== process.env.ADMIN_KEY) {
    return { statusCode: 401, body: "Unauthorized" };
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    return { statusCode: 500, body: "VAPID keys not configured" };
  }
  const opts = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN };
  const prefs = getStore({ name: "vaara-parent-reminders", ...opts });
  const subs = getStore({ name: "vaara-push-subscriptions", ...opts });
  const rotas = getStore({ name: "vaara-meal-rotas", ...opts });

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:pawanram0823@gmail.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );

  const now = new Date();
  const results = { members: 0, sent: 0, failed: 0, noSub: 0 };
  const { blobs } = await prefs.list();

  for (const b of blobs) {
    const record = await prefs.get(b.key, { type: "json" });
    if (!record) continue;
    results.members++;

    const rota = await rotas.get(record.rotaId || "kvhgc967", { type: "json" });
    // Optional ?only=meal|halfday|holiday|swap to preview one kind of reminder.
    const only = ((event.queryStringParameters || {}).only || "").toLowerCase();
    function keep(key) {
      if (!only) return true;
      if (only === "meal") return /\|meal$/.test(key);
      if (only === "halfday" || only === "half") return /\|halfday$/.test(key);
      if (only === "holiday") return /\|holiday$/.test(key);
      if (only === "swap") return key.indexOf("swap|") === 0;
      return true;
    }
    // Find the first upcoming item(s) (today out to 21 days) relevant to this
    // parent, so the test shows a real, concrete reminder.
    let lines = [];
    let sample = false;
    if (rota) {
      for (let d = 0; d <= 21 && !lines.length; d++) {
        const probe = Object.assign({}, record, { leadDays: d, leadSet: true });
        const out = engine.buildReminders(probe, rota, now);
        const filtered = [];
        for (let i = 0; i < out.lines.length; i++) if (keep(out.keys[i])) filtered.push(out.lines[i]);
        if (filtered.length) lines = filtered;
      }
    }
    // If a meal preview was asked for but this child has no upcoming meal day,
    // show a clearly-labelled sample in the exact production format.
    if (!lines.length && only === "meal") {
      const kid = (record.children && record.children[0]) || "Your child";
      const tmr = engine.addDaysISO(engine.istParts(now).date, 1);
      const sampleRota = { days: [{ date: tmr, child: kid, groceries: "2kg rice, 1kg toor dal, 500g curd" }], events: [], proposals: [] };
      const out = engine.buildReminders(Object.assign({}, record, { leadDays: 1, leadSet: true }), sampleRota, now);
      lines = out.lines;
      sample = true;
    }
    const body = sample
      ? "TEST (sample) — this is how a meal-day reminder will look:\n" + lines.join("\n")
      : lines.length
        ? "TEST — this is how your reminders will look:\n" + lines.join("\n")
        : "TEST — your reminders are set up. You'll get a nudge at your chosen time when a school date is coming up.";

    // A short IST time stamp makes each test push distinct, so iOS shows it
    // instead of coalescing identical repeats during testing.
    const stamp = new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(11, 19);
    const sub = await subs.get(b.key, { type: "json" });
    if (!sub || !sub.subscription) { results.noSub++; continue; }
    try {
      await webpush.sendNotification(
        sub.subscription,
        JSON.stringify({ title: "Vaara test reminder (" + stamp + ")", body, url: "/parentplanner" })
      );
      results.sent++;
    } catch (e) {
      if (e.statusCode === 410 || e.statusCode === 404) { await subs.delete(b.key); }
      results.failed++;
    }
  }

  return { statusCode: 200, body: JSON.stringify(results) };
};
