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

// A typed rule must never collapse a meal to a repeating dish. One generated week per keyword,
// on the cuisines that carry a full pool (mangalorean/goan are thin on their own, with or without
// a rule — a separate issue, not caused by rules). Breakfast and lunch want 7; dinner wants 6,
// because the 7th day is the eat-out/flexible day.
const KEYWORD_MEAL = [
  ["idli daily", "bfastName", 7], ["dosa daily", "bfastName", 7], ["poha daily", "bfastName", 7],
  ["upma daily", "bfastName", 7], ["oats daily", "bfastName", 7], ["paratha daily", "bfastName", 7],
  ["bread daily", "bfastName", 7], ["smoothie daily", "bfastName", 7],
  ["rice daily", "lunch", 7], ["paneer daily", "lunch", 7], ["dal daily", "lunch", 7], ["rasam daily", "lunch", 7],
  ["paneer daily", "dinner", 6], ["dal daily", "dinner", 6], ["paratha daily", "dinner", 6],
  ["chapati daily", "dinner", 6], ["chapati daily and eggs", "dinner", 6],
];
const FULL_CUISINES = ["tamil", "karnataka", "kerala", "andhra", "north-indian", "continental"];

test("no typed rule collapses breakfast, lunch or dinner into a repeating dish", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "eggetarian" });
  const bad = await page.evaluate(`(() => {
    const KM = ${JSON.stringify(KEYWORD_MEAL)}, CU = ${JSON.stringify(FULL_CUISINES)}, out = [];
    for (const [rule, meal, want] of KM) for (const c of CU) {
      profile.cuisine = [c]; profile.dailyRules = parseDailyRules(rule);
      let worst = 99;
      for (let k = 0; k < 4; k++) { generatePlan(); const v = new Set(plan.filter(d=>d&&d[meal]&&d[meal]!=="Out / Flexible").map(d=>d[meal])).size; if (v < worst) worst = v; }
      if (worst < want) out.push(rule + " | " + meal + " | " + c + " | " + worst + "/" + want);
    }
    return out;
  })()`);
  assert.deepStrictEqual(bad, [], "a rule collapsed a meal: " + bad.join("  ;  "));
  assert.deepStrictEqual(page.__errors, []);
});

test("every added rule dish still passes the diet filter for a vegetarian house", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "vegetarian" });
  const leaked = await page.evaluate(`(() => {
    const rules = ["idli daily","dosa daily","upma daily","oats daily","paratha daily","bread daily","paneer daily","dal daily","rice daily","chapati daily"];
    const out = [];
    for (const r of rules) { profile.dailyRules = parseDailyRules(r);
      for (const c of ["tamil","north-indian"]) { profile.cuisine=[c];
        for (let k=0;k<3;k++){ generatePlan();
          plan.forEach(d => { const s = [d.bfastName,d.lunch,d.dinner].join(" ").toLowerCase();
            if (/chicken|mutton|fish|prawn|egg|anda/.test(s)) out.push(r+": "+s); });
        } } }
    return out;
  })()`);
  assert.deepStrictEqual(leaked, [], "non-veg dish leaked into a vegetarian plan");
});
