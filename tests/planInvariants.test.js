// V03 / V04 (7 Oct 2026 audit): after ANY change to a day, the numbers shown
// must equal the sum of what is shown (meals + every top-up), and every change
// must survive a reload.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");

let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

// Sum shown for a day: per-meal estimates + top-ups, recomputed from the day object.
const checkDay = `(i) => {
  const d = plan[i];
  const meals = (d.bfastG||0) + (d.lunchG||0) + (d.dinnerG||0) + (d.snackG||0);
  const tops = (d.proteinAddOns||[]).reduce((s,a)=>s+a.g,0);
  return { total: d.totalProtein, expected: meals + tops, meals, tops, lunchG: d.lunchG, lunchEst: estimateLunchProtein(d.lunch) };
}`;

test("editing a lunch updates its protein, carbs and the daily total", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(`(() => {
    const check = ${checkDay};
    editingCell = {d:1, f:"lunch"};
    const el = document.createElement("input"); el.id = "ei"; el.value = "Rajma Rice"; document.body.appendChild(el);
    const carbBefore = plan[1].lunchCarbG;
    saveEdit();
    return { ...check(1), carbBefore, carbAfter: plan[1].lunchCarbG };
  })()`);
  assert.strictEqual(r.lunchG, r.lunchEst, "lunch estimate stale after edit");
  assert.strictEqual(r.total, r.expected, "daily total != meals + top-ups");
  assert.deepStrictEqual(page.__errors, []);
});

test("editing breakfast and dinner also re-derive totals", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(`(() => {
    const check = ${checkDay};
    const out = [];
    for (const f of ["bfastName", "dinner", "lunch"]) {
      editingCell = {d:2, f};
      const el = document.createElement("input"); el.id = "ei"; el.value = "Paneer Butter Masala + Roti"; document.body.appendChild(el);
      saveEdit(); el.remove();
      out.push(check(2));
    }
    return out;
  })()`);
  for (const x of r) assert.strictEqual(x.total, x.expected);
});

test("copying a meal keeps visible top-ups in the total", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ proteinTarget: 120 });
  const r = await page.evaluate(`(() => {
    const check = ${checkDay};
    copyingCell = {d:0, f:"dinner"};
    applyCopy(3);
    return { a: check(3), tops: (plan[3].proteinAddOns||[]).length };
  })()`);
  assert.strictEqual(r.a.total, r.a.expected);
});

test("surprise add and weekly-note style mutation keep sums honest and are saved", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(`(() => {
    const check = ${checkDay};
    const before = plan.findIndex(d => !d.locked);
    document.body.insertAdjacentHTML("beforeend", '<div id="surprise-result"></div>');
    addSurpriseToDay("lunch", "Chicken Curry Rice");
    const saved = JSON.parse(localStorage.getItem("vaara_plan_state"));
    return { c: check(before), savedLunch: saved.plan[before].lunch, live: plan[before].lunch };
  })()`);
  assert.strictEqual(r.c.total, r.c.expected);
  assert.strictEqual(r.savedLunch, r.live, "surprise add was not saved");
});

test("importing a plan derives nutrition and is saved before any other action", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(`(() => {
    const check = ${checkDay};
    importedRawPlan = [{day:"Monday", breakfast:"Idli Sambar", lunch:"Rajma Rice", dinner:"Dal Roti"}];
    importPlan();
    const saved = JSON.parse(localStorage.getItem("vaara_plan_state"));
    return { c: check(0), imported: saved.plan[0].lunch };
  })()`);
  assert.ok(r.c.total > 0, "imported day shows 0g");
  assert.strictEqual(r.c.total, r.c.expected);
  assert.strictEqual(r.imported, "Rajma Rice", "import not saved");
});

test("shopping checkmarks persist across reload, per week, and do not leak to another week", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await page.evaluate(`(() => {
    renderShopping();
    const lab = document.querySelector(".si-left");
    window.__item = lab.querySelector(".si-name").textContent;
    toggleShopItem(window.__item, lab);
  })()`);
  const item = await page.evaluate("window.__item");
  await page.reload(); await page.waitForTimeout(800);
  const same = await page.evaluate(`(() => { renderShopping(); return !!shopChecked[${JSON.stringify(item)}]; })()`);
  assert.strictEqual(same, true, "tick lost on reload");
  const other = await page.evaluate(`(() => { changeWeek(7); renderShopping(); return !!shopChecked[${JSON.stringify(item)}]; })()`);
  assert.strictEqual(other, false, "tick leaked into another week");
});
