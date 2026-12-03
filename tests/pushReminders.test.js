const { test } = require("node:test");
const assert = require("node:assert");
const { istParts, isDue, buildMessage } = require("../netlify/functions/send-push-reminders.js");
const { buildPlanRecord, storeKey } = require("../netlify/functions/push-plan-sync.js");

const plan = (extra = {}) => ({
  reminder: { time: "07:00" },
  days: [{ date: "2026-10-12", bfast: "Idli Sambar", lunch: "Fish Curry Rice", dinner: "Chapati Dal" }],
  ...extra,
});
// 07:10 IST on 12 Oct 2026 = 01:40 UTC
const at = (iso) => new Date(iso);

test("IST date rolls over at 18:30 UTC", () => {
  assert.strictEqual(istParts(at("2026-10-12T18:29:00Z")).date, "2026-10-12");
  assert.strictEqual(istParts(at("2026-10-12T18:30:00Z")).date, "2026-10-13");
});

test("due only inside the hour starting at the chosen time", () => {
  assert.strictEqual(isDue(plan(), at("2026-10-12T01:00:00Z")), false); // 06:30 IST, early
  assert.strictEqual(isDue(plan(), at("2026-10-12T01:30:00Z")), true);  // 07:00 IST
  assert.strictEqual(isDue(plan(), at("2026-10-12T02:29:00Z")), true);  // 07:59 IST
  assert.strictEqual(isDue(plan(), at("2026-10-12T02:30:00Z")), false); // 08:00 IST, window over
});

// The job runs once an hour, on the hour India time (30 past in UTC, see netlify.toml).
// Every chosen time must be caught by exactly one run, never early, at most 59 minutes late.
test("hourly runs: every chosen time goes out exactly once, at the first whole hour at or after it", () => {
  const runs = [];
  for (let h = 0; h < 24; h++) runs.push(new Date(Date.UTC(2026, 9, 11, 18, 30 + h * 60, 40))); // 00:00:40 IST on 12 Oct, then hourly
  for (let m = 0; m < 1440; m += 5) {
    const hhmm = String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
    const hits = runs.filter((r) => isDue({ reminder: { time: hhmm } }, r));
    assert.strictEqual(hits.length, 1, hhmm + " is caught by exactly one hourly run");
    const late = (istParts(hits[0]).minutes - m + 1440) % 1440;
    assert.ok(late >= 0 && late < 60, hhmm + " lands " + late + " minutes after the chosen time");
  }
});

test("an 11:30 PM reminder still goes out at the midnight run", () => {
  const p = { reminder: { time: "23:30" } };
  assert.strictEqual(isDue(p, at("2026-10-12T17:30:30Z")), false); // 23:00 IST, before the time
  assert.strictEqual(isDue(p, at("2026-10-12T18:30:30Z")), true);  // 00:00 IST
  assert.strictEqual(isDue(p, at("2026-10-12T19:30:30Z")), false); // 01:00 IST, not again
});

test("the schedule in netlify.toml is hourly, on the hour India time, for both reminder jobs", () => {
  const toml = require("fs").readFileSync(require("path").join(__dirname, "..", "netlify.toml"), "utf8");
  for (const fn of ["send-push-reminders", "parent-reminders"]) {
    const m = toml.match(new RegExp('\\[functions\\."' + fn + '"\\]\\s*\\n\\s*schedule = "([^"]+)"'));
    assert.ok(m, fn + " has a schedule");
    assert.strictEqual(m[1], "30 * * * *", fn + " runs once an hour at 30 past UTC, which is on the hour in India");
  }
});

test("never sends twice on the same IST day", () => {
  assert.strictEqual(isDue(plan({ lastSentDate: "2026-10-12" }), at("2026-10-12T01:40:00Z")), false);
  assert.strictEqual(isDue(plan({ lastSentDate: "2026-10-11" }), at("2026-10-12T01:40:00Z")), true);
});

test("message names today's real dishes and says tap to send", () => {
  const m = buildMessage(plan(), at("2026-10-12T01:40:00Z"));
  assert.ok(m.body.includes("Idli Sambar") && m.body.includes("Fish Curry Rice") && m.body.includes("Chapati Dal"));
  assert.ok(m.body.includes("Tap to send"));
});

test("no message when today is not in the stored plan (never send a stale or generic one)", () => {
  assert.strictEqual(buildMessage(plan(), at("2026-10-13T01:40:00Z")), null);
  assert.strictEqual(buildMessage({ days: [{ date: "2026-10-12" }] }, at("2026-10-12T01:40:00Z")), null);
});

test("long dish names are shortened and nothing contains an em dash", () => {
  const long = "A".repeat(80);
  const m = buildMessage(plan({ days: [{ date: "2026-10-12", bfast: long, lunch: "", dinner: "" }] }), at("2026-10-12T01:40:00Z"));
  assert.ok(m.body.length < 120);
  assert.ok(!m.title.includes("—") && !m.body.includes("—"));
});

test("buildPlanRecord accepts a good request and drops bad dates", () => {
  const r = buildPlanRecord({
    reminder: { on: true, time: "07:30" },
    days: [{ date: "2026-10-12", bfast: "Poha" }, { date: "not-a-date", bfast: "x" }],
  });
  assert.strictEqual(r.reminder.time, "07:30");
  assert.strictEqual(r.days.length, 1);
});

test("buildPlanRecord rejects bad time, off switch, and missing days", () => {
  assert.strictEqual(buildPlanRecord({ reminder: { on: true, time: "25:00" }, days: [] }), null);
  assert.strictEqual(buildPlanRecord({ reminder: { on: false, time: "07:00" }, days: [] }), null);
  assert.strictEqual(buildPlanRecord({ reminder: { on: true, time: "07:00" } }), null);
});

test("storeKey matches push-subscribe.js: email first, anon hash otherwise", () => {
  assert.strictEqual(storeKey(" A@B.com ", "https://x"), "email-a@b.com");
  assert.match(storeKey("", "https://x"), /^anon-[0-9a-f]{24}$/);
});
