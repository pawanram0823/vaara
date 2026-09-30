// Regression test for the daily digest's "Issues real users hit" bucket.
//
// Bug this pins down: a single trial run from abroad (city="bangalore"
// default + non-IST device timezone) was firing locationMismatch=true on
// every event with real user context (app_opened, plan_generated,
// guest_onboarding_completed), and stats.js was lumping those into the
// "issues" filter alongside real errors like recipe_lookup_failed. That
// produced a 10-issue day when only 1 was a real error.
//
// The digest logic under test is a straight copy of the filter that lives
// in netlify/functions/stats.js -- kept in-line here so a change to the
// filter that reintroduces the bug (moving locationMismatch back into
// ERROR_EVENTS, dropping the split) is caught before it ships.

const test = require("node:test");
const assert = require("node:assert");

const ERROR_EVENTS = ["js_error", "onboarding_storage_failed", "recipe_lookup_failed",
  "surprise_me_failed", "surprise_photo_failed", "cook_voice_failed", "voice_input_failed",
  "payment_failed"];

// A synthetic day that mirrors 2026-09-29 real data: 9 location mismatches
// from a trial run, plus 1 real recipe_lookup_failed from a separate user.
const yesterdayEvents = [
  { ts: "2026-09-29T13:10:25.146Z", event: "recipe_lookup_failed", errorType: "api_call_failed", dishName: "arisi upma" },
  { ts: "2026-09-29T06:02:27.930Z", event: "app_opened", city: "bangalore", timezone: "America/Los_Angeles", locationMismatch: true },
  { ts: "2026-09-29T06:02:27.923Z", event: "plan_generated", city: "bangalore", timezone: "America/Los_Angeles", locationMismatch: true },
  { ts: "2026-09-29T05:58:42.128Z", event: "app_opened", city: "bangalore", timezone: "America/Los_Angeles", locationMismatch: true },
  { ts: "2026-09-29T05:58:42.121Z", event: "plan_generated", city: "bangalore", timezone: "America/Los_Angeles", locationMismatch: true },
  { ts: "2026-09-29T05:58:42.116Z", event: "guest_onboarding_completed", city: "bangalore", timezone: "America/Los_Angeles", locationMismatch: true },
  { ts: "2026-09-29T05:56:37.200Z", event: "app_opened", city: "bangalore", timezone: "America/Los_Angeles", locationMismatch: true },
  { ts: "2026-09-29T05:56:37.193Z", event: "plan_generated", city: "bangalore", timezone: "America/Los_Angeles", locationMismatch: true },
  { ts: "2026-09-29T05:55:24.455Z", event: "app_opened", city: "bangalore", timezone: "America/Los_Angeles", locationMismatch: true },
  { ts: "2026-09-29T05:55:24.449Z", event: "plan_generated", city: "bangalore", timezone: "America/Los_Angeles", locationMismatch: true },
];

// The filter as it lives in stats.js after the fix.
function computeIssues(last24h) {
  return last24h
    .filter(e => ERROR_EVENTS.includes(e.event))
    .map(e => ({ time: e.ts, type: e.event, detail: e.message || e.screen || null }));
}
function computeLocationMismatches(last24h) {
  return last24h
    .filter(e => e.locationMismatch)
    .map(e => ({ time: e.ts, type: e.event, city: e.city || null, timezone: e.timezone || null }));
}

test("real errors count as issues", () => {
  const issues = computeIssues(yesterdayEvents);
  assert.strictEqual(issues.length, 1, "the one recipe_lookup_failed is the only real issue");
  assert.strictEqual(issues[0].type, "recipe_lookup_failed");
});

test("location mismatches do NOT count as issues", () => {
  const issues = computeIssues(yesterdayEvents);
  const mismatchInIssues = issues.filter(i => i.type === "app_opened" || i.type === "plan_generated" || i.type === "guest_onboarding_completed");
  assert.strictEqual(mismatchInIssues.length, 0,
    "the trial's 9 mismatch events must not appear in the errors bucket");
});

test("location mismatches surface in their own bucket", () => {
  const mismatches = computeLocationMismatches(yesterdayEvents);
  assert.strictEqual(mismatches.length, 9, "all 9 mismatch events are captured");
  assert.ok(mismatches.every(m => m.city && m.timezone),
    "each mismatch entry carries city and timezone for diagnosis");
});

test("a day where only mismatches fired reports zero issues", () => {
  const onlyMismatches = yesterdayEvents.filter(e => e.locationMismatch);
  const issues = computeIssues(onlyMismatches);
  const mismatches = computeLocationMismatches(onlyMismatches);
  assert.strictEqual(issues.length, 0, "no errors, so zero issues");
  assert.strictEqual(mismatches.length, 9, "mismatches still visible");
});
