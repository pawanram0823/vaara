"use strict";
// School dates that changed after the school's sheets were written. Applied to every class's events wherever they
// are read (the class page and the reminders), so the sheets' old wording can never bring the old dates back.
//
// 18 Dec 2026: Pawan called the school. Tue 22 Dec is the last working day and it is a full day. The Christmas
// holidays start Wed 23 Dec. The sheets still list 23 Dec as a Professional Development half day and 24 Dec as
// "Christmas Holiday Begins".
const LAST_DAY = "2026-12-22";
const FIRST_HOLIDAY = "2026-12-23";
const HOLIDAY_TITLE = "Christmas Holidays";
const LAST_DAY_EVENT = {
  date: LAST_DAY, title: "Last school day before the holidays", type: "event", half: false, lastDay: true,
  note: "Full day, usual pickup. Christmas holidays start Wed 23 Dec.",
};
const FIRST_HOLIDAY_EVENT = { date: FIRST_HOLIDAY, title: HOLIDAY_TITLE, type: "holiday", half: false };
// The rest of the break, school days only (school reopens Mon 4 Jan). Paarijatha's sheet stops the break at 24 Dec,
// so any of these days with no holiday entry gets one.
const BREAK_DAYS = ["2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"];

// Only a class whose list holds the school's Christmas break (or the old 22/23 Dec entries) is changed.
function hasBreak(events) {
  return events.some(e => e && (((e.date === LAST_DAY || e.date === FIRST_HOLIDAY) && (e.type === "halfday" || e.half || e.type === "holiday")) ||
    (e.type === "holiday" && /christmas/i.test(e.title || "") && e.date >= FIRST_HOLIDAY && e.date <= "2027-01-01")));
}
// 18 Dec 2026: Pawan asked to take the Sat 19 Dec Family Photo off the class pages and the reminders.
// Both sheets word it "Family Photo" or "Kriyothsava / Family Photo", so any 19 Dec entry that names it is dropped.
function isDroppedEvent(e) { return !!(e && e.date === "2026-12-19" && /family\s*photo/i.test(e.title || "")); }
function fixSchoolDates(events) {
  if (!Array.isArray(events)) return events;
  if (events.some(isDroppedEvent)) events = events.filter(e => !isDroppedEvent(e));
  if (!hasBreak(events)) return events;
  const out = [];
  for (const e of events) {
    if (!e) continue;
    const t = String(e.title || "");
    if (e.date === LAST_DAY || e.date === FIRST_HOLIDAY) {
      // No half day on either date, and one clear entry each (added below).
      if (e.type === "halfday" || e.half || e.type === "holiday" || e.lastDay) continue;
      if (e.date === FIRST_HOLIDAY && /professional development|\bpd\s*day\b|\bpdd\b/i.test(t)) continue;
    }
    // 24 Dec is no longer the first day, so it reads like the rest of the break (and joins it as one run).
    if (e.date === "2026-12-24" && e.type === "holiday" && /christmas/i.test(t)) { out.push(Object.assign({}, e, { title: HOLIDAY_TITLE })); continue; }
    out.push(e);
  }
  out.push(Object.assign({}, LAST_DAY_EVENT), Object.assign({}, FIRST_HOLIDAY_EVENT));
  for (const d of BREAK_DAYS) {
    if (!out.some(e => e.date === d && e.type === "holiday")) out.push({ date: d, title: HOLIDAY_TITLE, type: "holiday", half: false });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

module.exports = { fixSchoolDates, isDroppedEvent, LAST_DAY, FIRST_HOLIDAY };
