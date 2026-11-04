"use strict";
const test = require("node:test");
const assert = require("node:assert");
const SU = require("../js/standups.js");

test("dates typed the way parents type them still read correctly", () => {
  assert.strictEqual(SU.parseDate("Nov 23 rd", "2026-11-04"), "2026-11-23");
  assert.strictEqual(SU.parseDate("Nov 16th", "2026-11-04"), "2026-11-16");
  assert.strictEqual(SU.parseDate("Sep 21st", "2026-11-04"), "2026-09-21");
  assert.strictEqual(SU.parseDate("June 29th", "2026-11-04"), "2026-06-29");
  assert.strictEqual(SU.parseDate("Jan 5", "2026-12-20"), "2027-01-05", "January after December means next year");
  assert.strictEqual(SU.parseDate("Brahmakamala - Nov 2026", "2026-11-04"), null);
  assert.strictEqual(SU.parseDate("Date", "2026-11-04"), null);
  assert.strictEqual(SU.parseDate("Feb 31st", "2026-11-04"), null);
});

test("names show as first names only; blank means open", () => {
  assert.strictEqual(SU.firstNameOf("avyan chintal "), "Avyan");
  assert.strictEqual(SU.firstNameOf("Farah Susan Binu"), "Farah");
  assert.strictEqual(SU.firstNameOf("Aryaveer D"), "Aryaveer");
  assert.strictEqual(SU.firstNameOf(""), "");
  assert.strictEqual(SU.firstNameOf(undefined), "");
});

test("the real November sheet reads into three days with the open slots marked", () => {
  const out = SU.parse(SU.SNAPSHOT.sheets.filter(x => !x.kind), "2026-11-04");
  assert.deepStrictEqual(out.map(e => e.date), ["2026-11-16", "2026-11-23", "2026-11-30"]);
  assert.deepStrictEqual(out[0].slots.map(s => s.name), ["Avyan", "Samvid", "Farah"]);
  assert.deepStrictEqual(out[1].slots.map(s => s.name), ["Vaanya", "", ""]);
  assert.deepStrictEqual(out[2].slots.map(s => [s.start, s.name]), [["2:45 PM", "Aryaveer"], ["3:00 PM", ""], ["3:15 PM", ""]]);
  assert.ok(out.every(e => e.kind === "standup"));
  assert.ok(!JSON.stringify(out.map(e => e.slots.map(s => s.name))).match(/Chintal|Binu|Susan/), "the shown name is first name only");
  assert.strictEqual(out[0].slots[2].full, "Farah Susan Binu", "the full name is kept for the owner view only");
  assert.strictEqual(out[0].slots[0].full, "Avyan Chintal");
});

test("a parent observation tab is picked up the moment someone fills it, and kept apart from stand-ups", () => {
  const sheets = SU.SNAPSHOT.sheets.filter(x => !x.kind).concat([{ name: "Parent Observation", rows: [["Date", "Time Slot", "Name"], ["Nov 18th", "9:00 AM to 9:30 AM", "Reha Patel"], ["Nov 18th", "9:30 AM to 10:00 AM", ""]] }]);
  const out = SU.parse(sheets, "2026-11-04");
  const ob = out.filter(e => e.kind === "observation");
  assert.strictEqual(ob.length, 1);
  assert.deepStrictEqual(ob[0].slots.map(s => [s.start, s.name]), [["9:00 AM", "Reha"], ["9:30 AM", ""]]);
  assert.strictEqual(out.filter(e => e.kind === "standup").length, 3);
});

test("junk rows, empty tabs and odd cells never break the rest", () => {
  const out = SU.parse([{ name: "x", rows: [null, "text", [], [1, 2, 3], ["Nov 16th"], ["Nov 16th", "lunch"], ["Nov 16th", "2:45 PM to 2:55 PM", 12]] }, { name: "y" }, null], "2026-11-04");
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].slots[0].name, "12");
  assert.deepStrictEqual(SU.parse(undefined, "2026-11-04"), []);
});

test("the parent observation sheet's own layout: month row, merged day cells, a name and a duration", () => {
  const rows = [
    ["Please enter the child's name"], ["Vaanya Liya Taarush", "Date (Tuesday)", "Name", "Duration(select Full day / Half day)"],
    ["Vaanya Liya Taarush", "Nov 2026", "Nov 2026", "Nov 2026"],
    ["Vaanya Liya Taarush", "17th", "Liya", "Full Day( 9.00 am to 2.30 pm)"],
    ["Vaanya Liya Taarush", "", "Taarush", "Full Day( 9.00 am to 2.30 pm)"],
    ["Vaanya Liya Taarush", "24th", "Vaanya", "Half Day"],
    ["Vaanya Liya Taarush", "", "", "Choose the time slot"],
    ["Please Note:"], ["The signup sheet closes on Nov 2nd, 2026"], ["", "", "", ""],
  ];
  const ev = SU.parse([{ name: "Sheet1", rows }], "2026-11-04").filter(e => e.kind === "observation");
  assert.deepStrictEqual(ev.map(e => e.date), ["2026-11-17", "2026-11-24"]);
  assert.deepStrictEqual(ev[0].slots.map(s => s.name), ["Liya", "Taarush"], "the blank date under a merged cell belongs to the same day");
  assert.strictEqual(ev[0].slots[1].start, "Full day"); assert.strictEqual(ev[0].slots[1].label, "Full Day (9.00 am to 2.30 pm)");
  assert.deepStrictEqual(ev[1].slots.map(s => s.name), ["Vaanya", ""], "'Choose the time slot' with no name is an open slot");
  assert.strictEqual(ev[0].closed, "2026-11-02", "the sheet says when sign-ups closed");
  assert.strictEqual(SU.parse([{ name: "Sheet1", rows: [["Date"], ["", "17th", "Liya", "Full Day"]] }], "2026-11-04").length, 0, "no month row, nothing guessed");
});

test("the observation sheet still reads when its month is a real date and its days are plain numbers", () => {
  const rows = [["", "Date (Tuesday)", "Name", "Duration(select Full day / Half day)"], ["", 46327, 46327, 46327],
    ["", 17, "Liya", "Full Day( 9.00 am to 2.30 pm)"], ["", "", "Taarush", "Full Day( 9.00 am to 2.30 pm)"]];
  const ev = SU.parse([{ name: "Sheet1", rows }], "2026-11-04");
  assert.strictEqual(ev.length, 1); assert.strictEqual(ev[0].date, "2026-11-17");
  assert.deepStrictEqual(ev[0].slots.map(s => s.name), ["Liya", "Taarush"]);
});
