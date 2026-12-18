"use strict";
const test = require("node:test");
const assert = require("node:assert");
const V = require("../js/parent-voice-core.js");
const seed = require("../netlify/functions/_school-events-seed.js");

const events = seed.events;
const ctx = {
  today: "2026-12-18", className: "Brahmakamala", mine: ["Anagha"], events,
  days: [{ date: "2027-01-12", child: "Anagha", meals: 20, groceries: "rice, dal" }, { date: "2027-02-10", child: "Anagha", meals: 20, groceries: "" }, { date: "2027-01-14", child: "Riya", meals: 20 }],
  standups: [{ kind: "standup", date: "2027-01-20", slots: [{ name: "Anagha", start: "9:00 AM", label: "9:00 AM" }, { name: "", start: "9:30 AM", label: "9:30 AM" }] }],
  proposals: []
};
const a = (q, c) => V.answer(q, c || ctx);

test("events are loaded", () => assert.ok(Array.isArray(events) && events.length > 40));
test("meal day", () => { assert.match(a("When is my childs communal meal?").text, /Tue 12 Jan/); assert.match(a("How many days until my meal day?").text, /in 25 days/); });
test("meal day this month falls back to the next one", () => assert.match(a("What is my meal day this month?").text, /no meal day in December.*Tue 12 Jan/));
test("groceries", () => assert.match(a("What groceries do I need for my meal day?").text, /rice, dal/));
test("next holiday", () => assert.equal(a("When is the next holiday?").kind, "answer"));
test("last school day is Tuesday 22 Dec", () => assert.match(a("When is the last school day before Christmas?").text, /Tue 22 Dec/));
test("school reopens 4 Jan", () => assert.match(a("When does school reopen?").text, /Mon 4 Jan/));
test("half day pick up", () => { const r = a("When is the next half day?"); assert.match(r.text, /11:30/); assert.match(a("What time is pick up on a half day?").text, /11:30/); });
test("reminder question about a half day gets the half day", () => { const r = a("Remind me of the next half day."); assert.match(r.text, /half day/i); assert.ok(r.actions.some(x => x.id === "reminders")); });
test("reminders question still works", () => assert.ok(a("How do I get reminders?").actions.some(x => x.id === "reminders")));
test("this week and tomorrow", () => { assert.match(a("What is on this week?").text, /Nothing is listed/); assert.match(a("What do I need to do tomorrow?").text, /Sat 19 Dec/); });
test("stand-up", () => assert.match(a("When is my stand-up?").text, /Wed 20 Jan|Wed 20 Jan at/));
test("ptm label has no double brackets", () => assert.doesNotMatch(a("When is the next PTM?").text, /\(\s*[^)]*\([^)]*\)\)/));
test("republic day", () => assert.match(a("Is there school on Republic Day?").text, /Republic Day/));
test("other families are refused", () => { for (const q of ["Who swapped with me?", "Who is bringing the meal next week?", "What did the other parents bring?"]) assert.equal(a(q).kind, "private", q); });
test("things the page does not hold get the honest answer", () => { for (const q of ["What is the school fee?", "What is the teacher's phone number?", "What is the lunch menu in the canteen?"]) assert.equal(a(q).kind, "unknown", q); assert.equal(a("What is the school fee?").text, V.NOT_THERE); });
test("no child picked", () => assert.match(a("When is my meal day?", Object.assign({}, ctx, { mine: [] })).text, /Tap your child's name first/));
test("never uses an em dash", () => { for (const q of ["next holiday", "my meal day", "half day", "ptm", "privacy", "swap my day", "banana"]) assert.doesNotMatch(a(q).text, /\u2014/); });
test("last day of the academic year", () => {
  for (const q of ["When is the last day for Anagha this academic year?", "last day of school this year", "when does the academic year end"]) assert.match(a(q).text, /Wed 7 Apr.*half day.*vacation starts Mon 12 Apr/, q);
  assert.match(a("When is the last school day before Christmas?").text, /Tue 22 Dec/);
});

// Thousands of ways a parent might ask. Each phrasing also gets polite and spoken wrappers around it.
const PRE = ["", "hey ", "please tell me ", "can you tell me ", "i want to know ", "tell me ", "quick question "], SUF = ["", " please", " na", " ?"];
for (const f of ["voiceVariations", "voiceHeldOut", "voiceBlind"]) {
  const groups = require("./fixtures/" + f + ".js");
  test("many ways of asking: " + f, () => {
    let total = 0; const bad = [];
    for (const g of groups) for (const q of g.qs) for (const p of PRE) for (const s of SUF) {
      const r = a(p + q + s); total++;
      if (!(g.ok.test(r.text) && (!g.kind || r.kind === g.kind))) bad.push(g.id + ": " + p + q + s + " -> " + r.text.slice(0, 60));
    }
    assert.ok(total > 300, "enough variations");
    assert.deepStrictEqual(bad.slice(0, 10), [], bad.length + " of " + total + " variations answered wrongly");
  });
}
