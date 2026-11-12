// Family calendar core: every rule that decides "does the week line up" is proven here.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const C = require("../calendar-core.js");

const TODAY = "2026-10-28"; // a Wednesday
const school = (o) => C.sanitizeEvent({ kind: "school", needsParent: true, ...o });
const parent = (who, o) => C.sanitizeEvent({ kind: "parent", who, ...o });

test("the core file has no em or en dashes", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "calendar-core.js"), "utf8");
  assert.ok(!/[\u2013\u2014]/.test(src));
});

test("sanitizeEvent rejects what cannot be an entry", () => {
  assert.strictEqual(C.sanitizeEvent(null), null);
  assert.strictEqual(C.sanitizeEvent({ kind: "other", title: "x", date: TODAY }), null);
  assert.strictEqual(C.sanitizeEvent({ kind: "school", title: "", date: TODAY }), null);
  assert.strictEqual(C.sanitizeEvent({ kind: "school", title: "PTM", date: "2026-02-30" }), null);
  assert.strictEqual(C.sanitizeEvent({ kind: "school", title: "PTM", date: "tomorrow" }), null);
  assert.strictEqual(C.sanitizeEvent({ kind: "parent", who: "p3", title: "Meeting", date: TODAY }), null);
  assert.strictEqual(C.sanitizeEvent({ kind: "parent", title: "Meeting", date: TODAY }), null);
});

test("sanitizeEvent cleans and normalises", () => {
  const e = school({ title: "  PTM\u0007   with   class teacher ", date: "2026-10-30", start: "16:00", end: "15:00", note: "x".repeat(500), assignee: "p2" });
  assert.strictEqual(e.title, "PTM with class teacher");
  assert.strictEqual(e.start, "16:00");
  assert.strictEqual(e.end, null, "an end before the start is dropped");
  assert.strictEqual(e.allDay, false);
  assert.strictEqual(e.note.length, 200);
  assert.strictEqual(e.assignee, "p2");
  assert.strictEqual(e.who, "school");
  assert.match(e.id, /^[a-z0-9]{6,24}$/);
  assert.strictEqual(school({ title: "Holiday", date: TODAY }).allDay, true);
});

test("a multi day entry blocks whole days and ignores times", () => {
  const e = school({ title: "Diwali break", date: "2026-11-09", endDate: "2026-11-13", start: "09:00", end: "10:00" });
  assert.strictEqual(e.endDate, "2026-11-13");
  assert.strictEqual(e.start, null);
  assert.strictEqual(e.allDay, true);
  assert.strictEqual(school({ title: "x", date: "2026-11-09", endDate: "2026-11-01" }).endDate, undefined, "end before start is dropped");
  assert.strictEqual(school({ title: "x", date: "2026-11-09", endDate: "2027-11-01" }).endDate, undefined, "a year long span is refused");
});

test("only school entries that need a parent can be assigned; parents cannot", () => {
  assert.strictEqual(school({ title: "Holiday", date: TODAY, needsParent: false, assignee: "p1" }).assignee, null);
  assert.strictEqual(school({ title: "PTM", date: TODAY, assignee: "p9" }).assignee, null);
  assert.strictEqual(parent("p1", { title: "Meeting", date: TODAY, needsParent: true, assignee: "p2" }).assignee, null);
  assert.strictEqual(parent("p1", { title: "Meeting", date: TODAY, needsParent: true }).needsParent, false);
  assert.strictEqual(school({ title: "PTM", date: TODAY, needsParent: "true" }).needsParent, true);
});

test("mergeEvents keeps one copy of a repeated entry, counts bad ones, and respects the cap", () => {
  const first = C.mergeEvents([], [{ kind: "school", title: "PTM", date: "2026-10-30", start: "16:00", needsParent: true }, { kind: "nope" }]);
  assert.strictEqual(first.added, 1);
  assert.strictEqual(first.skipped, 1);
  const again = C.mergeEvents(first.events, [{ kind: "school", title: "ptm", date: "2026-10-30", start: "16:00", needsParent: true }]);
  assert.strictEqual(again.added, 0);
  assert.strictEqual(again.events.length, 1);
  const capped = C.mergeEvents([], [1, 2, 3].map(i => ({ kind: "school", title: "E" + i, date: TODAY })), 2);
  assert.strictEqual(capped.events.length, 2);
});

test("overlap: touching times do not clash, real overlap does", () => {
  const a = parent("p1", { title: "A", date: TODAY, start: "16:00", end: "17:00" });
  assert.strictEqual(C.overlaps(a, parent("p1", { title: "B", date: TODAY, start: "17:00", end: "18:00" })), false);
  assert.strictEqual(C.overlaps(a, parent("p1", { title: "B", date: TODAY, start: "16:30", end: "17:30" })), true);
  assert.strictEqual(C.overlaps(a, parent("p1", { title: "B", date: "2026-10-29", start: "16:00", end: "17:00" })), false);
});

test("overlap: all day, multi day and start-only entries", () => {
  const timed = parent("p1", { title: "A", date: "2026-11-10", start: "09:00", end: "10:00" });
  assert.strictEqual(C.overlaps(timed, parent("p1", { title: "Trip", date: "2026-11-09", endDate: "2026-11-12" })), true);
  assert.strictEqual(C.overlaps(timed, parent("p1", { title: "Off", date: "2026-11-10" })), true, "all day blocks everything");
  const startOnly = parent("p1", { title: "Call", date: TODAY, start: "16:00" });
  assert.strictEqual(C.overlaps(startOnly, parent("p1", { title: "B", date: TODAY, start: "16:45", end: "17:30" })), true, "start only means one hour");
  assert.strictEqual(C.overlaps(startOnly, parent("p1", { title: "B", date: TODAY, start: "17:00", end: "17:30" })), false);
});

test("analyse: covered, clash, open and nobody", () => {
  const ptm = (o) => school({ title: "PTM", date: "2026-10-30", start: "16:00", end: "17:00", ...o });
  const meetingP1 = parent("p1", { title: "Board meeting", date: "2026-10-30", start: "15:30", end: "16:30" });
  const meetingP2 = parent("p2", { title: "Client call", date: "2026-10-30", start: "16:30", end: "18:00" });

  let r = C.analyse([ptm({ assignee: "p2" })], TODAY, "2026-11-30")[0];
  assert.strictEqual(r.status, "covered");

  r = C.analyse([ptm({ assignee: "p1" }), meetingP1], TODAY, "2026-11-30")[0];
  assert.strictEqual(r.status, "clash");
  assert.deepStrictEqual(r.free, ["p2"]);
  assert.strictEqual(r.conflicts.p1[0].title, "Board meeting");

  r = C.analyse([ptm(), meetingP1], TODAY, "2026-11-30")[0];
  assert.strictEqual(r.status, "open");
  assert.deepStrictEqual(r.free, ["p2"]);

  r = C.analyse([ptm(), meetingP1, meetingP2], TODAY, "2026-11-30")[0];
  assert.strictEqual(r.status, "nobody");
  assert.deepStrictEqual(r.free, []);

  r = C.analyse([ptm()], TODAY, "2026-11-30")[0];
  assert.strictEqual(r.status, "open");
  assert.deepStrictEqual(r.free, ["p1", "p2"]);
});

test("analyse ignores holidays, entries outside the window, and counts multi day entries", () => {
  const holiday = school({ title: "Diwali", date: "2026-11-08", needsParent: false });
  const far = school({ title: "Annual day", date: "2027-03-01" });
  assert.deepStrictEqual(C.analyse([holiday, far], TODAY, "2026-11-30"), []);
  const camp = school({ title: "School camp pickup week", date: "2026-11-09", endDate: "2026-11-11" });
  const trip = parent("p1", { title: "Trip", date: "2026-11-10", endDate: "2026-11-14" });
  const r = C.analyse([camp, trip], TODAY, "2026-11-30")[0];
  assert.deepStrictEqual(r.free, ["p2"]);
  const inWindow = C.analyse([camp], "2026-11-11", "2026-11-12");
  assert.strictEqual(inWindow.length, 1, "an entry still running on the first day of the window is included");
});

test("needsAttention lists clash, nobody and open, not covered", () => {
  const ok = school({ title: "A", date: "2026-11-02", assignee: "p1" });
  const open = school({ title: "B", date: "2026-11-03" });
  const rows = C.needsAttention(C.analyse([ok, open], TODAY, "2026-11-30"));
  assert.deepStrictEqual(rows.map(r => r.event.title), ["B"]);
});

test("agenda groups by day, all day first, multi day entries repeat", () => {
  const a = school({ title: "Late", date: "2026-11-02", start: "15:00" });
  const b = school({ title: "Early", date: "2026-11-02", start: "09:00" });
  const c = school({ title: "Holiday", date: "2026-11-02", needsParent: false });
  const d = school({ title: "Break", date: "2026-11-02", endDate: "2026-11-03", needsParent: false });
  const days = C.agenda([a, b, c, d], "2026-11-02", "2026-11-04");
  assert.strictEqual(days.length, 3);
  assert.deepStrictEqual(days[0].items.map(i => i.event.title), ["Break", "Holiday", "Early", "Late"]);
  assert.deepStrictEqual(days[1].items.map(i => [i.event.title, i.continued]), [["Break", true]]);
  assert.deepStrictEqual(days[2].items, []);
});

test("guessNeedsParent", () => {
  for (const t of ["PTM", "Annual day", "Early pickup 1pm", "Parent teacher meeting", "Sports day"]) assert.strictEqual(C.guessNeedsParent(t), true, t);
  for (const t of ["Diwali holiday", "School closed", "Unit test", "Winter break"]) assert.strictEqual(C.guessNeedsParent(t), false, t);
  assert.strictEqual(C.guessNeedsParent("Zebra day"), true, "unknown shows up so a parent can untick it");
});

test("parseQuick reads dates and times in everyday sentences", () => {
  const cases = [
    ["PTM Friday 4pm", { title: "PTM", date: "2026-10-30", start: "16:00", end: null }],
    ["dentist 12 Nov 3 to 4:30pm", { title: "dentist", date: "2026-11-12", start: "15:00", end: "16:30" }],
    ["meeting tomorrow 14:00", { title: "meeting", date: "2026-10-29", start: "14:00", end: null }],
    ["Annual day on 5th December at 10am", { title: "Annual day", date: "2026-12-05", start: "10:00", end: null }],
    ["parent teacher meeting next monday 11-1pm", { title: "parent teacher meeting", date: "2026-11-02", start: "11:00", end: "13:00" }],
    ["Diwali holiday 8 nov", { title: "Diwali holiday", date: "2026-11-08", start: null, end: null }],
    ["coffee with Anu 15/11 5pm", { title: "coffee with Anu", date: "2026-11-15", start: "17:00", end: null }],
    ["budget review today 3pm-4pm", { title: "budget review", date: TODAY, start: "15:00", end: "16:00" }],
    ["sports day Dec 12", { title: "sports day", date: "2026-12-12", start: null, end: null }],
    ["swimming 2026-11-20 7am", { title: "swimming", date: "2026-11-20", start: "07:00", end: null }],
    ["Wednesday trip", { title: "trip", date: "2026-11-04", start: null, end: null }],
    ["this wednesday lunch", { title: "lunch", date: TODAY, start: null, end: null }],
    ["12 Jan sports", { title: "sports", date: "2027-01-12", start: null, end: null }],
  ];
  for (const [text, want] of cases) assert.deepStrictEqual(C.parseQuick(text, TODAY), want, text);
});

test("parseQuick drops a weekday word left over next to an explicit date", () => {
  const T = "2026-10-30";
  assert.strictEqual(C.parseQuick("Thu 5 Nov Anagha swimming 5 to 6pm", T).title, "Anagha swimming");
  assert.strictEqual(C.parseQuick("Sat 7 Nov birthday party 5pm", T).title, "birthday party");
  assert.strictEqual(C.parseQuick("swimming 5 Nov Thursday", T).title, "swimming");
  assert.strictEqual(C.parseQuick("Tue dentist 4pm", T).title, "dentist", "a weekday that gave the date is unchanged");
  assert.strictEqual(C.parseQuick("5 Nov Thursday", T).title, "Thursday", "a title is never emptied");
});

test("parseQuick never invents a date or a time", () => {
  assert.deepStrictEqual(C.parseQuick("lunch at 4", TODAY), { title: "lunch at 4", date: null, start: null, end: null });
  assert.strictEqual(C.parseQuick("something", TODAY).date, null);
  assert.strictEqual(C.parseQuick("31 Feb party", TODAY).date, null);
  assert.strictEqual(C.parseQuick("", TODAY).title, "");
  assert.strictEqual(C.parseQuick("this month review", TODAY).date, null, "month is not Monday");
});

const ics = (lines) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n");
const vevent = (...p) => ["BEGIN:VEVENT", ...p, "END:VEVENT"];

test("parseICS reads one off events and converts UTC to local time", () => {
  const text = ics([...vevent("SUMMARY:Board meeting", "DTSTART:20261105T043000Z", "DTEND:20261105T053000Z")]);
  const { events } = C.parseICS(text, { fromDate: TODAY, toDate: "2026-12-31", tzOffsetMin: 330 });
  assert.deepStrictEqual(events, [{ title: "Board meeting", date: "2026-11-05", start: "10:00", end: "11:00" }]);
});

test("parseICS: floating times stay as written, all day end is exclusive, escapes and folded lines", () => {
  const text = ics([
    ...vevent("SUMMARY:Offsite\\, Pune", "DTSTART;VALUE=DATE:20261109", "DTEND;VALUE=DATE:20261112"),
    ...vevent("SUMMARY:Standup with a very long title that gets ", " folded by the exporter","DTSTART;TZID=Asia/Kolkata:20261106T093000", "DTEND;TZID=Asia/Kolkata:20261106T094500"),
  ]);
  const { events } = C.parseICS(text, { fromDate: TODAY, toDate: "2026-12-31", tzOffsetMin: 330 });
  assert.strictEqual(events[0].title, "Offsite, Pune");
  assert.strictEqual(events[0].date, "2026-11-09");
  assert.strictEqual(events[0].endDate, "2026-11-11", "DTEND of the 12th means the entry ends on the 11th");
  assert.strictEqual(events[1].title, "Standup with a very long title that gets folded by the exporter");
  assert.strictEqual(events[1].start, "09:30");
  assert.strictEqual(events[1].end, "09:45");
});

test("parseICS expands weekly meetings with BYDAY, COUNT, EXDATE and UNTIL", () => {
  const weekly = ics(vevent("SUMMARY:Team sync", "DTSTART:20261102T050000Z", "DTEND:20261102T053000Z", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5", "EXDATE:20261104T050000Z"));
  const r = C.parseICS(weekly, { fromDate: "2026-11-01", toDate: "2026-12-31", tzOffsetMin: 330 });
  // COUNT=5 is 2, 4, 9, 11, 16 Nov. EXDATE removes the 4th but does not shorten the series.
  assert.deepStrictEqual(r.events.map(e => e.date), ["2026-11-02", "2026-11-09", "2026-11-11", "2026-11-16"]);
  assert.strictEqual(r.events[0].start, "10:30");
  const until = ics(vevent("SUMMARY:Daily", "DTSTART:20261102T100000", "DTEND:20261102T103000", "RRULE:FREQ=DAILY;UNTIL=20261105T235959"));
  assert.strictEqual(C.parseICS(until, { fromDate: "2026-11-01", toDate: "2026-12-31" }).events.length, 4);
  const biweekly = ics(vevent("SUMMARY:Fortnightly", "DTSTART:20261102T100000", "DTEND:20261102T103000", "RRULE:FREQ=WEEKLY;INTERVAL=2"));
  assert.deepStrictEqual(C.parseICS(biweekly, { fromDate: "2026-11-01", toDate: "2026-11-30" }).events.map(e => e.date), ["2026-11-02", "2026-11-16", "2026-11-30"]);
  const monthly = ics(vevent("SUMMARY:Review", "DTSTART:20261015T100000", "DTEND:20261015T110000", "RRULE:FREQ=MONTHLY"));
  assert.deepStrictEqual(C.parseICS(monthly, { fromDate: "2026-11-01", toDate: "2027-01-31" }).events.map(e => e.date), ["2026-11-15", "2026-12-15", "2027-01-15"]);
});

test("parseICS skips cancelled and free entries, hides titles on request, and counts what it cannot expand", () => {
  const text = ics([
    ...vevent("SUMMARY:Cancelled", "STATUS:CANCELLED", "DTSTART:20261105T100000", "DTEND:20261105T110000"),
    ...vevent("SUMMARY:FYI", "TRANSP:TRANSPARENT", "DTSTART:20261105T100000", "DTEND:20261105T110000"),
    ...vevent("SUMMARY:Salary review with Meera", "DTSTART:20261106T100000", "DTEND:20261106T110000"),
    ...vevent("SUMMARY:Second Tuesday", "DTSTART:20261110T100000", "DTEND:20261110T110000", "RRULE:FREQ=MONTHLY;BYDAY=2TU"),
  ]);
  const r = C.parseICS(text, { fromDate: TODAY, toDate: "2026-12-31", busyOnly: true });
  assert.deepStrictEqual(r.events.map(e => e.title), ["Busy", "Busy"]);
  assert.strictEqual(r.skipped, 1);
  assert.ok(!JSON.stringify(r).includes("Salary"), "private titles do not leak when hidden");
});

test("parseICS output passes sanitizeEvent as a parent entry", () => {
  const text = ics(vevent("SUMMARY:Call", "DTSTART:20261105T100000", "DTEND:20261105T110000"));
  const { events } = C.parseICS(text, { fromDate: TODAY, toDate: "2026-12-31" });
  const e = C.sanitizeEvent({ ...events[0], kind: "parent", who: "p2" });
  assert.strictEqual(e.who, "p2");
  assert.strictEqual(e.start, "10:00");
});

test("shareText says who is going, with names, and has no dashes", () => {
  const names = { p1: "Pawan", p2: "Vidya" };
  const ptm = school({ title: "PTM", date: "2026-10-30", start: "16:00", end: "17:00", assignee: "p2" });
  const open = school({ title: "Annual day", date: "2026-11-02" });
  const clash = school({ title: "Open house", date: "2026-11-03", start: "10:00", end: "11:00", assignee: "p1" });
  const busy = parent("p1", { title: "Meeting", date: "2026-11-03", start: "10:30", end: "11:30" });
  const nobody = school({ title: "Early pickup", date: "2026-11-04", start: "12:00", end: "13:00" });
  const b1 = parent("p1", { title: "x", date: "2026-11-04", start: "11:30", end: "13:30" });
  const b2 = parent("p2", { title: "y", date: "2026-11-04", start: "11:30", end: "13:30" });
  const text = C.shareText([ptm, open, clash, busy, nobody, b1, b2], names, TODAY, "2026-11-30");
  assert.match(text, /PTM, Fri 30 Oct, 4pm: Vidya is going/);
  assert.match(text, /Annual day, Mon 2 Nov: not decided yet \(Pawan or Vidya can go\)/);
  assert.match(text, /Open house, Tue 3 Nov, 10am: Pawan is down to go but is busy: check/);
  assert.match(text, /Early pickup, Wed 4 Nov, 12pm: nobody is free: needs a decision/);
  assert.ok(!/[\u2013\u2014]/.test(text));
  assert.match(C.shareText([], names, TODAY, "2026-11-30"), /Nothing at school needs a parent/);
});

test("both parents going: counts as covered only when both are free, and shows up in the share text and the phone feed", () => {
  const names = { p1: "Pawan", p2: "Vidya" };
  const school = C.sanitizeEvent({ kind: "school", who: "school", title: "Annual day", date: "2026-11-20", start: "10:00", end: "12:00", needsParent: true, assignee: "both" });
  assert.equal(school.assignee, "both", "'both' is a valid choice");
  assert.equal(C.sanitizeEvent({ kind: "school", title: "Annual day", date: "2026-11-20", needsParent: true, assignee: "everyone" }).assignee, null, "anything else is dropped");
  assert.equal(C.sanitizeEvent({ kind: "school", title: "Holiday", date: "2026-11-20", needsParent: false, assignee: "both" }).assignee, null, "an entry that needs no parent has nobody assigned");
  assert.equal(C.analyse([school], "2026-11-20", "2026-11-20")[0].status, "covered", "both free");
  const busy = C.sanitizeEvent({ kind: "parent", who: "p2", title: "Dentist", date: "2026-11-20", start: "11:00", end: "11:30" });
  const r = C.analyse([school, busy], "2026-11-20", "2026-11-20")[0];
  assert.equal(r.status, "clash", "one of them is busy, so both cannot go");
  assert.match(C.shareText([school], names, "2026-11-19", "2026-11-30"), /both of you are going/);
  assert.match(C.shareText([school, busy], names, "2026-11-19", "2026-11-30"), /both are down to go but Vidya is busy/);
  assert.match(C.toICS([school], names, "x", "2026-11-19T00:00:00Z"), /Annual day \(both parents go\)/);
});

test("an entry for both parents makes both of them busy", () => {
  const dinner = C.sanitizeEvent({ kind: "parent", who: "both", title: "Dinner at the Rao's", date: "2026-11-20", start: "19:00", end: "21:00" });
  assert.equal(dinner.who, "both");
  assert.equal(C.sanitizeEvent({ kind: "parent", who: "everyone", title: "x", date: "2026-11-20" }), null, "any other name is refused");
  const school = C.sanitizeEvent({ kind: "school", title: "Concert", date: "2026-11-20", start: "19:30", needsParent: true });
  const r = C.analyse([school, dinner], "2026-11-20", "2026-11-20")[0];
  assert.equal(r.status, "nobody", "both are busy, so nobody is free");
  assert.deepStrictEqual(r.free, []);
});

// ---------- the Home team: helpers, days off, who takes her ----------
const team = [{ id: "hnanny1", name: "Nanny" }, { id: "hajja22", name: "Ajja" }];
const dance = { kind: "school", who: "school", title: "Dance class", date: "2026-10-30", start: "16:00", end: "17:30", needsParent: true };
const off = (who, title) => ({ kind: "parent", who, title: title || "Off", date: "2026-10-30", off: true });

test("a helper can be assigned, and is free unless busy or off", () => {
  const e = C.sanitizeEvent({ ...dance, assignee: "hajja22" }, team);
  assert.equal(e.assignee, "hajja22");
  const r = C.analyse([e], "2026-10-30", "2026-10-30", team)[0];
  assert.equal(r.status, "covered");
  const rOff = C.analyse([e, C.sanitizeEvent(off("hajja22"), team)], "2026-10-30", "2026-10-30", team)[0];
  assert.equal(rOff.status, "clash");
});

test("the nanny being off removes her from who is free, and the gap names who is left", () => {
  const evs = [C.sanitizeEvent(dance, team), C.sanitizeEvent(off("hnanny1", "Unwell"), team),
    C.sanitizeEvent({ kind: "parent", who: "p1", title: "Office", date: "2026-10-30" }, team),
    C.sanitizeEvent({ kind: "parent", who: "p2", title: "Office", date: "2026-10-30", start: "09:00", end: "17:00" }, team)];
  const r = C.analyse(evs, "2026-10-30", "2026-10-30", team)[0];
  assert.equal(r.status, "open"); // not "nobody": Ajja is free
  assert.deepEqual(r.free, ["hajja22"]);
  const none = C.analyse(evs.concat(C.sanitizeEvent(off("hajja22"), team)), "2026-10-30", "2026-10-30", team)[0];
  assert.equal(none.status, "nobody");
});

test("without a Home team the old behaviour holds: only the two parents count", () => {
  const evs = [C.sanitizeEvent(dance), C.sanitizeEvent({ kind: "parent", who: "p1", title: "x", date: "2026-10-30" }), C.sanitizeEvent({ kind: "parent", who: "p2", title: "y", date: "2026-10-30" })];
  assert.equal(C.analyse(evs, "2026-10-30", "2026-10-30")[0].status, "nobody");
});

test("a parent-only thing (a PTM) never offers a helper, and drops a helper assigned to it", () => {
  const ptm = C.sanitizeEvent({ kind: "school", who: "school", title: "PTM", date: "2026-10-30", needsParent: true, parentOnly: true, assignee: "hnanny1" }, team);
  assert.equal(ptm.assignee, null);
  const r = C.analyse([ptm], "2026-10-30", "2026-10-30", team)[0];
  assert.deepEqual(r.free, ["p1", "p2"]);
  assert.equal(C.guessParentOnly("PTM on Friday"), true);
  assert.equal(C.guessParentOnly("Dance class"), false);
});

test("an archived helper is not offered, but old entries naming them still read", () => {
  const arch = [{ id: "hnanny1", name: "Nanny", archived: true }];
  const e = C.sanitizeEvent({ ...dance, assignee: "hnanny1" }, arch);
  assert.equal(e.assignee, "hnanny1");
  assert.equal(C.analyse([C.sanitizeEvent(dance, arch)], "2026-10-30", "2026-10-30", arch)[0].free.includes("hnanny1"), false);
});

test("unknown helper ids are refused, and the people list is cleaned and capped", () => {
  assert.equal(C.sanitizeEvent({ kind: "parent", who: "hnobody", title: "x", date: "2026-10-30" }, team), null);
  const many = Array.from({ length: 40 }, (_, i) => ({ id: "h" + String(100000 + i), name: "P" + i }));
  assert.equal(C.sanitizePeople(many).length, C.MAX_PEOPLE);
  assert.deepEqual(C.sanitizePeople([{ id: "bad id", name: "x" }, { id: "hok123", name: "  Meera  " }, { id: "hok123", name: "dup" }]), [{ id: "hok123", name: "Meera" }]);
  assert.match(C.newHelperId(), /^h[a-z0-9]{4,11}$/);
});

test("share text and the phone feed use the helper's name", () => {
  const e = C.sanitizeEvent({ ...dance, assignee: "hajja22" }, team);
  const txt = C.shareText([e], { p1: "Pawan", p2: "Vidya" }, "2026-10-30", "2026-10-30", team);
  assert.match(txt, /Dance class, Fri 30 Oct, 4pm: Ajja is going/);
  assert.match(C.toICS([e], { p1: "Pawan", p2: "Vidya" }, "x", "2026-10-30T00:00:00Z", team), /Dance class \(Ajja goes\)/);
});

test("class rules: said once per class, case and spacing ignored, applied only to school entries", () => {
  assert.equal(C.ruleKey("  Swimming  "), C.ruleKey("swimming"));
  const rules = { swimming: { needsParent: false } };
  const out = C.applyRules([
    { kind: "school", who: "school", title: "Swimming", date: "2026-11-03", needsParent: true },
    { kind: "school", who: "school", title: "PTM", date: "2026-11-04", needsParent: true },
    { kind: "parent", who: "p1", title: "swimming", date: "2026-11-03" },
  ], rules);
  assert.equal(out[0].needsParent, false);
  assert.equal(out[1].needsParent, true);
  assert.equal(out[2].needsParent, undefined, "a parent's own entry is not a class");
  assert.deepEqual(C.applyRules([{ kind: "school", title: "x" }], null), [{ kind: "school", title: "x" }]);
});

// ---------- communal meal roster ----------
const HEAD = ["Date", "Name of the Child", "Contribution of Veggies/Fruits/Seeds etc", "Days", "No of Meals to be sent"];
const rosterSheet = (name, title, body) => ({ name, rows: [[title, "", "Children House Communal Meal", "", ""], HEAD].concat(body) });

test("roster: picks only the child's own days, with the groceries and the times", () => {
  const sheet = rosterSheet("December 2025", "December", [
    [1, "Anagha", "Flowers with stem - 10, Bananas - 2", "Monday", 28],
    [2, "Anika", "Cucumber - 1, Tomato - 1", "Tuesday", 28],
    [3, "Niranthara", "Carrots 1/4 kg", "Wednesday", 28],
  ]);
  const r = C.parseRoster([sheet], "Anagha", "2025-11-30");
  assert.strictEqual(r.isRoster, true);
  assert.strictEqual(r.events.length, 1);
  const e = r.events[0];
  assert.strictEqual(e.date, "2025-12-01");
  assert.strictEqual(e.title, "Communal meal");
  assert.strictEqual(e.start, "08:45");
  assert.strictEqual(e.end, "10:45");
  assert.strictEqual(e.needsParent, true);
  assert.match(e.note, /Flowers with stem - 10/);
  assert.match(e.note, /28 meals/);
  // The calendar entries (the part saved to the doc and synced to the server) carry only my child.
  // Other children appear only in roster (read in the browser for the swap picker) -- see the next test.
  assert.ok(!JSON.stringify(r.events).includes("Anika") && !JSON.stringify(r.events).includes("Niranthara"), "other children never enter the saved calendar entries");
  assert.ok(!r.matchedNames.some(n => /Anika|Niranthara/.test(n)), "other children are not among the matched names");
});

test("roster: other children appear only in the browser-only roster, never in the saved calendar entries", () => {
  // Anagha is the LAST row on purpose: by the time her saved event is built the roster already holds the
  // others, so any leak of class data into the saved entry would show up here.
  const sheet = rosterSheet("December 2025", "December", [
    [1, "Anika", "Cucumber", "Monday", 28],
    [2, "Niranthara", "Carrots", "Tuesday", 28],
    [3, "Anagha", "Flowers", "Wednesday", 28],
  ]);
  const r = C.parseRoster([sheet], "Anagha", "2025-11-30");
  assert.strictEqual(r.events.length, 1, "only my child's day becomes a saved entry");
  // roster (for the picker) does carry the class, by the user's explicit choice to allow direct swaps
  assert.ok(r.roster.some(x => x.name === "Anika") && r.roster.some(x => x.name === "Niranthara"), "the picker sees the class");
  // but the events (persisted + synced) never do, whatever the row order
  assert.ok(!JSON.stringify(r.events).includes("Anika") && !JSON.stringify(r.events).includes("Niranthara"), "saved entries stay private to my child");
});

test("roster: matches on first name and tolerates 'Aaryaveer B'", () => {
  const sheet = rosterSheet("July 25", "July 2025", [[1, "Aaryaveer B", "Cucumber - 1", "Tuesday", 27], [2, "Atharva Amogh", "Carrots", "Wednesday", 27]]);
  assert.strictEqual(C.parseRoster([sheet], "Aaryaveer", "2025-06-01").events.length, 1);
  assert.strictEqual(C.parseRoster([sheet], "aaryaveer", "2025-06-01").events.length, 1);
});

test("roster: a tab for two months moves on when the day number drops, and the weekday keeps it honest", () => {
  const sheet = rosterSheet("March and April 2026", "March 2026 & April 2026", [
    [30, "Tarini", "x", "Monday", 29],
    [31, "Saanvi", "y", "Tuesday", 29],
    [1, "Tarini", "z", "Wednesday", 29], // 1 April 2026 is a Wednesday
    [2, "Anagha", "w", "Thursday", 29],
  ]);
  const r = C.parseRoster([sheet], "Tarini", "2026-03-01");
  assert.deepStrictEqual(r.events.map(e => e.date), ["2026-03-30", "2026-04-01"]);
  const a = C.parseRoster([sheet], "Anagha", "2026-03-01");
  assert.deepStrictEqual(a.events.map(e => e.date), ["2026-04-02"]);
});

test("roster: a month label row moves to that month, and December into January rolls the year", () => {
  const sheet = rosterSheet("May & June 25", "May and June 2025", [
    ["May", "", "", "", ""],
    [30, "Riyanshika", "a", "Friday", 27],
    ["June", "", "", "", ""],
    [2, "Anagha", "b", "Monday", 27],
  ]);
  assert.deepStrictEqual(C.parseRoster([sheet], "Anagha", "2025-05-01").events.map(e => e.date), ["2025-06-02"]);
  const wrap = rosterSheet("December 2025 & January 2026", "December 2025 & January 2026", [
    [31, "Anagha", "a", "Wednesday", 28],
    [2, "Anagha", "b", "Friday", 28], // 2 January 2026 is a Friday
  ]);
  assert.deepStrictEqual(C.parseRoster([wrap], "Anagha", "2025-12-01").events.map(e => e.date), ["2025-12-31", "2026-01-02"]);
});

test("roster: days already gone are left out, a swapped day says so", () => {
  const sheet = rosterSheet("October 2025", "Oct-25", [
    [7, "Farah", "Cucumber", "Tuesday", 28, "swapped"],
    [14, "Farah", "Carrots", "Tuesday", 28],
  ]);
  const r = C.parseRoster([sheet], "Farah", "2025-10-10");
  assert.deepStrictEqual(r.events.map(e => e.date), ["2025-10-14"]);
  const all = C.parseRoster([sheet], "Farah", "2025-10-01");
  assert.match(all.events[0].note, /Swapped/);
});

test("roster: a sheet that is not a roster is not mistaken for one, and no child name means no rows", () => {
  const other = { name: "Holidays", rows: [["Date", "Holiday"], ["2026-11-09", "Diwali"]] };
  assert.strictEqual(C.parseRoster([other], "Anagha", "2026-10-01").isRoster, false);
  const sheet = rosterSheet("December 2025", "December", [[1, "Anagha", "x", "Monday", 28]]);
  const none = C.parseRoster([sheet], "", "2025-11-01");
  assert.strictEqual(none.isRoster, true);
  assert.strictEqual(none.events.length, 0);
});

test("roster: a row whose weekday does not fit the date is skipped, not guessed", () => {
  const sheet = rosterSheet("December 2025", "December", [[1, "Anagha", "x", "Thursday", 28]]); // 1 Dec 2025 is a Monday
  assert.strictEqual(C.parseRoster([sheet], "Anagha", "2025-11-01").events.length, 0);
});

test("roster: the whole class's upcoming days come back for the swap picker, mine is flagged, past days dropped", () => {
  const sheet = rosterSheet("November 2026", "November 2026", [
    [2, "Farah", "Cucumber", "Monday", 29],
    [3, "Anagha", "Carrots", "Tuesday", 29],
    [4, "Tarini", "Dates", "Wednesday", 29],
    [5, "Ishaan", "Beans", "Thursday", 29],
  ]);
  const r = C.parseRoster([sheet], "Anagha", "2026-11-01");
  assert.strictEqual(r.roster.length, 4, "every upcoming family is listed");
  assert.deepStrictEqual(r.roster.map(x => x.date), ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"], "sorted by date");
  const mine = r.roster.filter(x => x.mine);
  assert.deepStrictEqual(mine.map(x => x.name), ["Anagha"], "only my child is flagged mine");
  assert.ok(r.roster.every(x => typeof x.name === "string" && x.name.length), "each row carries the child's name for the picker");
  // past days are not offered as swap targets
  const later = C.parseRoster([sheet], "Anagha", "2026-11-04");
  assert.deepStrictEqual(later.roster.map(x => x.date), ["2026-11-04", "2026-11-05"], "days already gone are left out of the picker too");
});

test("school events: single dates, multi-date cells and ranges all resolve, with types", () => {
  const sheet = { name: "November 2026", rows: [
    ["CH Month of November 2026", "", "", "", ""],
    ["Date", "Day", "Events", "Mode", "Location"],
    ["1 November 2026", "Sunday", "Kannada Rajyotsava", "-", "-"],
    ["2nd, 16th, 23rd, 30th November", "Monday", "Stand up Meeting", "Onsite", "-"],
    ["9 November 2026", "Monday", "Deepavali", "-", "-"],
    ["13 November 2026", "Friday", "Professional Development Day (Half Day for Children) 8:30 - 11:30 am", "-", "-"],
    ["14 November 2026", "Saturday", "CH GPTM", "Onsite", "-"],
  ] };
  const r = C.parseSchoolEvents([sheet], "2026-11-02");
  assert.strictEqual(r.isEvents, true);
  const byDate = {}; r.events.forEach(e => { byDate[e.date] = e; });
  // the multi-date stand-up cell expands to each listed Monday that is still upcoming
  assert.deepStrictEqual(r.events.filter(e => e.type === "standup").map(e => e.date), ["2026-11-02", "2026-11-16", "2026-11-23", "2026-11-30"]);
  assert.strictEqual(byDate["2026-11-09"].type, "holiday");
  assert.strictEqual(byDate["2026-11-13"].type, "halfday");
  assert.strictEqual(byDate["2026-11-13"].half, true);
  assert.match(byDate["2026-11-13"].title, /Professional Development Day/);
  assert.ok(!/8:30/.test(byDate["2026-11-13"].title), "times are stripped from the title");
  assert.strictEqual(byDate["2026-11-14"].type, "meeting");
  assert.ok(!byDate["2026-11-01"], "a date already past is dropped");
});

test("school events: a date range expands to every day in it", () => {
  const sheet = { name: "August 2026", rows: [
    ["CALENDAR EVENTS FOR THE MONTH OF AUGUST 2026", "", "", ""],
    ["Date", "Day", "Events", "Mode"],
    ["24th August to 26th August 2026", "Monday to Wednesday", "Individual PTMs", "Onsite"],
  ] };
  const r = C.parseSchoolEvents([sheet], "2026-08-01");
  assert.deepStrictEqual(r.events.map(e => e.date), ["2026-08-24", "2026-08-25", "2026-08-26"]);
  assert.strictEqual(r.events[0].type, "meeting");
});

test("school events: a PD day that is a holiday for children is a holiday, not a half day", () => {
  const sheet = { name: "December 2026", rows: [["Date", "Day", "Events"], ["23 December 2026", "Wednesday", "Professional Development Day - Holiday for children"], ["18 December 2026", "Friday", "Professional Development Day - Half day for children"]] };
  const r = C.parseSchoolEvents([sheet], "2026-12-01");
  const hol = r.events.find(e => e.date === "2026-12-23"), half = r.events.find(e => e.date === "2026-12-18");
  assert.strictEqual(hol.type, "holiday"); assert.strictEqual(hol.half, false);
  assert.strictEqual(half.type, "halfday"); assert.strictEqual(half.half, true);
});

test("school events: a sheet with no Events column is not treated as an events calendar", () => {
  const notEvents = { name: "x", rows: [["Date", "Name of the Child", "Contribution", "Days"], [2, "Anagha", "x", "Monday"]] };
  assert.strictEqual(C.parseSchoolEvents([notEvents], "2026-11-01").isEvents, false);
});

test("events sheet: real Excel date cells (serial numbers or Dates) are read, not just typed text", () => {
  // Shaped like the school's real November tab as the browser reads it: date cells are serial
  // numbers (46335 = 9 Nov 2026), plus one typed-text list row, and a header title row above.
  const serial = (iso) => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000);
  assert.strictEqual(serial("2026-11-09"), 46335);
  const sheet = { name: "November 2026", rows: [
    ["CH Month of November 2026", "", "", "", ""],
    ["", "", "", "", ""],
    ["Date", "Day", "Events", "Mode", "Location"],
    [serial("2026-11-01"), "Sunday", "Kannada Rajyotsava", "-", "-"],
    ["2nd, 16th, 23rd, 30th November", "Monday", "Stand up Meeting", "Onsite", "Respective environment"],
    [serial("2026-11-09"), "Monday", "Deepavali", "-", "-"],
    [serial("2026-11-10"), "Tuesday", "Balipadyami", "-", "-"],
    [serial("2026-11-13"), "Friday", "Professional Development Day\n(Half Day for Children)\n8:30 - 11:30 am\n", "-", "-"],
    [new Date(Date.UTC(2026, 10, 14)), "Saturday", "CH GPTM ", "Onsite", ""],
  ] };
  const r = C.parseSchoolEvents([sheet], "2026-11-02");
  const by = (d) => r.events.filter(e => e.date === d);
  assert.strictEqual(by("2026-11-09")[0].title, "Deepavali");
  assert.strictEqual(by("2026-11-09")[0].type, "holiday");
  assert.strictEqual(by("2026-11-10")[0].title, "Balipadyami");
  assert.strictEqual(by("2026-11-13")[0].type, "halfday");
  assert.strictEqual(by("2026-11-13")[0].half, true);
  assert.strictEqual(by("2026-11-14")[0].title, "CH GPTM", "a Date object works too");
  assert.strictEqual(by("2026-11-02").length, 1, "the typed list row still works");
  assert.strictEqual(by("2026-11-01").length, 0, "past days are dropped");
});

test("roster: each class day carries that family's grocery list, placeholders become empty", () => {
  const sheet = { name: "Nov 2026", rows: [
    ["Nov", "", "Children House Communal Meal", "", ""],
    ["Date", "Name of the Child", "Contribution of Veggies/Fruits/Seeds etc", "Days", "No of Meals to be sent"],
    ["2", "Aryaveer D", "Flowers with stem - 6, baking soda - 50gms,  beans - 1/4 kg", "Monday", "29"],
    ["3", "Farah", "x", "Tuesday", "29"],
    ["6", "Anagha", "beans - 1/4 kg, potato - 2 , paneer - 200gm", "Friday", "29"],
  ] };
  const r = C.parseRoster([sheet], "Anagha", "2026-11-01");
  const by = (n) => r.roster.find(x => x.name === n);
  assert.strictEqual(by("Aryaveer D").what, "Flowers with stem - 6, baking soda - 50gms, beans - 1/4 kg", "other families' lists are carried too, spaces tidied");
  assert.strictEqual(by("Farah").what, "", "an x placeholder is not a grocery list");
  assert.strictEqual(by("Anagha").what, "beans - 1/4 kg, potato - 2 , paneer - 200gm");
});
