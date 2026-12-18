// 18 Dec 2026: the school confirmed by phone that Tue 22 Dec is the last working day (a full day) and the
// Christmas holidays start Wed 23 Dec. The school's sheets still say 23 Dec is a half day and 24 Dec is when the
// holiday begins. Whatever a class has stored, the page and the reminders must say the new dates.
const test = require("node:test");
const assert = require("node:assert");
const { fixSchoolDates } = require("../netlify/functions/_school-date-fixes.js");
const cron = require("../netlify/functions/parent-reminders.js");

// What the live Brahmakamala page held before the fix (read 18 Dec 2026).
const STORED = [
  { date: "2026-12-19", title: "Family Photo", type: "event", half: false },
  { date: "2026-12-23", title: "Professional Development Day", type: "halfday", half: true },
  { date: "2026-12-24", title: "Christmas Holiday Begins", type: "holiday", half: false },
  { date: "2026-12-25", title: "Christmas Holidays", type: "holiday", half: false },
  { date: "2027-01-01", title: "Christmas Holidays", type: "holiday", half: false },
  { date: "2027-01-04", title: "School Reopens", type: "event", half: false },
];
const rota = () => ({ days: [{ date: "2026-12-22", child: "Anagha" }], events: STORED.map(e => Object.assign({}, e)), proposals: [] });

test("no half day on 22 or 23 Dec; 22 Dec is the last school day, the holidays run from 23 Dec", () => {
  const out = fixSchoolDates(STORED);
  assert.ok(!out.some(e => (e.date === "2026-12-22" || e.date === "2026-12-23") && (e.half || e.type === "halfday")));
  assert.deepStrictEqual(out.filter(e => e.date === "2026-12-23").map(e => e.type + " " + e.title), ["holiday Christmas Holidays"]);
  assert.deepStrictEqual(out.filter(e => e.date === "2026-12-24").map(e => e.type + " " + e.title), ["holiday Christmas Holidays"]);
  const last = out.filter(e => e.date === "2026-12-22");
  assert.strictEqual(last.length, 1); assert.strictEqual(last[0].half, false); assert.match(last[0].note, /Full day/);
  assert.ok(!out.some(e => e.date === "2026-12-19"), "the 19 Dec Family Photo is taken off (Pawan, 18 Dec)");
  assert.ok(out.some(e => e.date === "2027-01-04" && e.title === "School Reopens"), "other dates are untouched");
  assert.deepStrictEqual(fixSchoolDates(fixSchoolDates(STORED)), out, "running it twice changes nothing");
  assert.deepStrictEqual(fixSchoolDates([{ date: "2026-11-30", title: "x", type: "event" }]), [{ date: "2026-11-30", title: "x", type: "event" }], "a list without the Christmas break is left alone");
});

test("reminders: the evening before 22 Dec says full day; the evening before 23 Dec says the holidays start", () => {
  const rec = { children: ["Anagha"], leadDays: 1, time: "20:30", scope: "essentials" };
  const on21 = cron.buildReminders(rec, rota(), new Date("2026-12-21T20:30:00+05:30")).lines.join(" | ");
  assert.match(on21, /Last school day before the holidays tomorrow \(Tue,? 22 Dec\)\. Full day, usual pickup\. Christmas holidays start Wed 23 Dec\./);
  assert.ok(!/half day/i.test(on21));
  const on22 = cron.buildReminders(rec, rota(), new Date("2026-12-22T20:30:00+05:30")).lines.join(" | ");
  assert.match(on22, /^Christmas Holidays start tomorrow \(Wed,? 23 Dec\)\. No school until school reopens on Mon,? 4 Jan\.$/);
  const on23 = cron.buildReminders(rec, rota(), new Date("2026-12-23T20:30:00+05:30")).lines.join(" | ");
  assert.match(on23, /^Christmas Holidays tomorrow \(Thu,? 24 Dec\)$/, "24 Dec no longer says Begins");
  assert.ok(!/[\u2013\u2014]/.test(on21 + on22 + on23), "no dashes");
});

test("Paarijatha's sheet stops the break at 24 Dec: every school day from 23 Dec to 1 Jan still shows no school", () => {
  const paari = [
    { date: "2026-12-23", title: "Professional Development Day", type: "halfday", half: true },
    { date: "2026-12-24", title: "Christmas Holiday Begins", type: "holiday", half: false },
    { date: "2027-01-04", title: "School Reopens", type: "event", half: false },
  ];
  const out = fixSchoolDates(paari);
  const off = out.filter(e => e.type === "holiday").map(e => e.date);
  assert.deepStrictEqual(off, ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]);
  assert.ok(!out.some(e => e.date === "2026-12-26" || e.date === "2026-12-27"), "weekend left as it is");
  assert.ok(out.some(e => e.date === "2027-01-04" && /reopens/i.test(e.title)));
});

test("the Sat 19 Dec Family Photo is gone from the page data and the reminders, in both sheet wordings", () => {
  for (const title of ["Family Photo", "Kriyothsava / Family Photo"]) {
    const list = [{ date: "2026-12-19", title, type: "event" }, { date: "2027-01-04", title: "School Reopens", type: "event" }];
    assert.deepStrictEqual(fixSchoolDates(list).map(e => e.date), ["2027-01-04"], title);
  }
  assert.deepStrictEqual(fixSchoolDates([{ date: "2027-02-19", title: "Family Photo", type: "event" }]).length, 1, "a photo on another date is kept");
  const rec = { children: ["Anagha"], leadDays: 1, time: "20:30", scope: "all" };
  const r = { days: [], proposals: [], events: [{ date: "2026-12-19", title: "Kriyothsava / Family Photo", type: "event" }] };
  const lines = cron.buildReminders(rec, r, new Date("2026-12-18T20:30:00+05:30")).lines.join(" | ");
  assert.ok(!/photo/i.test(lines), lines);
});
