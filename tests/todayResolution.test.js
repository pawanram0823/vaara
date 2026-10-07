// V05 (7 Oct 2026 audit): "Just today" must never label another date as today.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function grab(name) {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} missing`);
  let depth = 0, j = html.indexOf("{", i);
  for (let k = j; k < html.length; k++) {
    if (html[k] === "{") depth++;
    else if (html[k] === "}" && --depth === 0) return html.slice(i, k + 1);
  }
  throw new Error("unbalanced " + name);
}
const src = ["calendarDayDiff", "resolveTodayIndex", "mondayOfWeek"].map(grab).join("\n");
const { calendarDayDiff, resolveTodayIndex, mondayOfWeek } = new Function(src + "\nreturn {calendarDayDiff,resolveTodayIndex,mondayOfWeek};")();
const d = (y, m, day, h = 12) => new Date(y, m - 1, day, h, 0, 0);

test("Wednesday 7 Oct with a plan starting Monday 12 Oct: today is NOT in the plan", () => {
  assert.strictEqual(resolveTodayIndex(d(2026, 10, 12, 0), d(2026, 10, 7)), -1);
});
test("each day of the displayed week resolves to its own index", () => {
  for (let i = 0; i < 7; i++) assert.strictEqual(resolveTodayIndex(d(2026, 10, 5, 0), d(2026, 10, 5 + i, 23)), i);
});
test("the day before and the day after the week are not in it", () => {
  assert.strictEqual(resolveTodayIndex(d(2026, 10, 5), d(2026, 10, 4)), -1);
  assert.strictEqual(resolveTodayIndex(d(2026, 10, 5), d(2026, 10, 12)), -1);
});
test("start time of day does not shift the answer (start at 23:59, today at 00:01 next day)", () => {
  assert.strictEqual(resolveTodayIndex(d(2026, 10, 5, 23), d(2026, 10, 6, 0)), 1);
});
test("month and year boundaries", () => {
  assert.strictEqual(resolveTodayIndex(d(2026, 12, 28), d(2027, 1, 2)), 5);
  assert.strictEqual(calendarDayDiff(d(2026, 2, 27), d(2026, 3, 1)), 2);
});
test("Monday of the week: Sunday maps back six days, Monday to itself", () => {
  assert.strictEqual(mondayOfWeek(d(2026, 10, 11)).getDate(), 5);
  assert.strictEqual(mondayOfWeek(d(2026, 10, 12)).getDate(), 12);
  assert.strictEqual(mondayOfWeek(d(2026, 10, 7)).getDate(), 5);
});
test("renderCook has no silent fallback to day 0 and blocks sending a notice", () => {
  assert.ok(!/diffDays<=6\)\s*\?\s*diffDays\s*:\s*0/.test(html), "silent day-0 fallback is back");
  assert.match(html, /if\(!cookMsgSendable\)\{ toast\(/);
  assert.match(html, /const dayLabel=`\$\{dayNameList/); // real date goes in the message
});
