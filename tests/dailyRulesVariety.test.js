// "Eggs daily" and "chapati daily" used to leave one dish in the dinner pool, so the planner
// showed the same dinner on all seven days. Proven here in the real page, with the real planner.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");

let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

const weeks = (n, rulesText) => `(() => {
  profile.dailyRules = parseDailyRules(${JSON.stringify(rulesText)});
  const out = [];
  for (let k = 0; k < ${n}; k++) { generatePlan(); out.push(plan.map(d => d.dinner)); }
  return out;
})()`;

test("eggs and chapati daily: seven different dinners, every one eggs with chapati", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "eggetarian", cuisine: ["karnataka"] });
  const all = await page.evaluate(weeks(15, "chapati daily, protein in the form of eggs"));
  for (const w of all) {
    assert.strictEqual(w.length, 7);
    assert.strictEqual(new Set(w).size, 7, "no dinner repeats in the week: " + w.join(" / "));
    for (const d of w) assert.ok(/egg/i.test(d) && /chapat/i.test(d), "still honours the rule: " + d);
  }
  assert.deepStrictEqual(page.__errors, []);
});

test("eggs daily alone also gives a different dinner each day", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "eggetarian" });
  const all = await page.evaluate(weeks(10, "eggs daily"));
  for (const w of all) assert.strictEqual(new Set(w).size, 7, w.join(" / "));
});

test("the egg count is the household's own", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "eggetarian", eggCount: "2" });
  const all = await page.evaluate(weeks(5, "chapati daily, eggs"));
  for (const w of all) for (const d of w) assert.ok(/\b2\b/.test(d) || /Omelette \+ Chapati/.test(d), d);
});

test("a vegetarian house with an egg rule gets no eggs: the rule steps back", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "vegetarian" });
  const all = await page.evaluate(weeks(10, "chapati daily, eggs"));
  for (const w of all) for (const d of w) assert.ok(!/egg|anda/i.test(d), "no egg for a vegetarian: " + d);
});

test("refreshing a dinner always changes it, with or without a daily rule", async (t) => {
  if (!h) return t.skip("no chromium");
  for (const rules of ["", "chapati daily, protein in the form of eggs"]) {
    const page = await h.open({ diet: "eggetarian", cuisine: ["karnataka"] });
    const r = await page.evaluate(`(() => {
      profile.dailyRules = parseDailyRules(${JSON.stringify(rules)});
      generatePlan();
      const same = [];
      for (let k = 0; k < 40; k++) { const before = plan[2].dinner; regenMeal(2, "dinner"); if (plan[2].dinner === before) same.push(before); }
      return same;
    })()`);
    assert.deepStrictEqual(r, [], "a refresh gave back the dish already shown (rules: '" + rules + "')");
    assert.deepStrictEqual(page.__errors, []);
  }
});

test("refreshing a whole day changes its breakfast, lunch and dinner", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "eggetarian", cuisine: ["karnataka"] });
  const r = await page.evaluate(`(() => {
    generatePlan();
    let b = 0, l = 0, d = 0;
    for (let k = 0; k < 30; k++) { const o = { ...plan[3] }; regenDay(3); if (plan[3].bfastName === o.bfastName) b++; if (plan[3].lunch === o.lunch) l++; if (plan[3].dinner === o.dinner) d++; }
    return { b, l, d };
  })()`);
  assert.deepStrictEqual(r, { b: 0, l: 0, d: 0 });
});
