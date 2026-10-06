const { test } = require("node:test");
const assert = require("node:assert");
const { MESSAGES, istDateString, pickMessage, alreadySentToday } = require("../netlify/functions/send-push-daily.js");

test("IST date rolls over at 18:30 UTC, not midnight UTC", () => {
  assert.strictEqual(istDateString(new Date("2026-10-06T18:29:00Z")), "2026-10-06");
  assert.strictEqual(istDateString(new Date("2026-10-06T18:30:00Z")), "2026-10-07");
});

test("alreadySentToday blocks a second send on the same IST day, allows the next", () => {
  const now = new Date("2026-10-06T11:30:00Z");
  assert.strictEqual(alreadySentToday("2026-10-06", now), true);
  assert.strictEqual(alreadySentToday("2026-10-05", now), false);
  assert.strictEqual(alreadySentToday(undefined, now), false);
});

test("pickMessage rotates daily and always returns a known message", () => {
  const a = pickMessage(new Date("2026-10-06T11:30:00Z"));
  const b = pickMessage(new Date("2026-10-07T11:30:00Z"));
  assert.ok(MESSAGES.includes(a) && MESSAGES.includes(b));
  assert.notStrictEqual(a, b);
});

test("messages contain no em dashes and never claim to know today's plan", () => {
  for (const m of MESSAGES) {
    assert.ok(!m.includes("—"), `em dash in: ${m}`);
    assert.ok(!/tonight is|today is|you're having/i.test(m), `claims a specific plan: ${m}`);
  }
});
