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

test("due only inside the 30 minute window starting at the chosen time", () => {
  assert.strictEqual(isDue(plan(), at("2026-10-12T01:00:00Z")), false); // 06:30 IST, early
  assert.strictEqual(isDue(plan(), at("2026-10-12T01:30:00Z")), true);  // 07:00 IST
  assert.strictEqual(isDue(plan(), at("2026-10-12T01:59:00Z")), true);  // 07:29 IST
  assert.strictEqual(isDue(plan(), at("2026-10-12T02:00:00Z")), false); // 07:30 IST, window over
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
