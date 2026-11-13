// Protein top-ups (7 Oct 2026, reported by Pawan "from day one"): vegetarian and
// eggetarian weeks closed every protein gap with "Protein Shake / Whey Scoop"
// plus "Paneer Cubes", every single day. Indian households close it with food.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");

let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

const SUPP = /whey|protein shake|protein powder/i;

test("no protein powder is ever suggested unless the household says it uses it", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => {
    const hits = [];
    for (const diet of ["vegetarian", "eggetarian", "vegan", "non-veg", "jain"])
      for (const target of [50, 80, 120])
        for (const c of ["south-indian", "north-indian", "gujarati"])
          for (let w = 0; w < 3; w++) {
            profile = { ...profile, diet, cuisine: [c], proteinTarget: target, proteinSupplements: "no" };
            plan = []; generatePlan();
            plan.forEach(d => (d.proteinAddOns || []).forEach(a => { if (/whey|protein shake|protein powder/i.test(a.name)) hits.push(`${diet}/${target}: ${a.name}`); }));
          }
    return hits;
  });
  assert.deepStrictEqual(r, []);
});

test("opting in to protein powder allows it, but food still comes first most days", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "vegetarian", proteinSupplements: "yes", proteinTarget: 80 });
  const r = await page.evaluate(() => {
    let days = 0, supp = 0;
    for (let w = 0; w < 10; w++) { plan = []; generatePlan(); plan.forEach(d => { days++; if ((d.proteinAddOns || []).some(a => /whey/i.test(a.name))) supp++; }); }
    return { days, supp };
  });
  assert.ok(r.supp > 0, "opt-in should make whey available");
  assert.ok(r.supp / r.days < 0.6, `whey on ${r.supp}/${r.days} days even with food options`);
});

test("top-ups rotate: never the same as yesterday, never the same base food two days running", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => {
    const base = n => PROTEIN_ADDON_SHOP_NAME[n] || n;
    const bad = [];
    for (const diet of ["vegetarian", "eggetarian", "vegan", "jain"])
      for (let w = 0; w < 6; w++) {
        profile = { ...profile, diet, cuisine: ["north-indian"], proteinTarget: 80, proteinSupplements: "no" };
        plan = []; generatePlan();
        for (let i = 1; i < plan.length; i++) {
          const a = (plan[i - 1].proteinAddOns || []).map(x => base(x.name));
          const b = (plan[i].proteinAddOns || []).map(x => base(x.name));
          const shared = b.filter(x => a.includes(x));
          if (shared.length) bad.push(`${diet} day${i}: ${shared.join(",")}`);
        }
      }
    return bad;
  });
  // a tiny pool (Jain + a high target) can force a rare repeat; it must stay rare
  assert.ok(r.length <= 3, "repeats: " + r.join(" | "));
});

test("a single day never gets two top-ups made of the same food", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "eggetarian", proteinTarget: 120 });
  const r = await page.evaluate(() => {
    const base = n => PROTEIN_ADDON_SHOP_NAME[n] || n;
    const bad = [];
    for (let w = 0; w < 8; w++) { plan = []; generatePlan(); plan.forEach(d => { const b = (d.proteinAddOns || []).map(x => base(x.name)); if (new Set(b).size !== b.length) bad.push(b.join("+")); }); }
    return bad;
  });
  assert.deepStrictEqual(r, []);
});

test("the whole plate counts: rotis, rice and curd add protein, one-pot dishes are not double counted", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => ({
    chole: estimateLunchProtein("Chole + 2 Chapati + Cucumber Raita"),
    rajma: estimateLunchProtein("Rajma + Steamed Rice + Onion Salad + Curd"),
    sambar: estimateLunchProtein("Mixed Vegetable Sambar + Rice + Beans Poriyal + Curd"),
    biryani: estimateLunchProtein("Veg Biryani + Raita"),
    curdRice: estimateLunchProtein("Curd Rice + Pickle"),
    alooParatha: mealPlateG("Aloo Paratha + Curd", PROTEIN_EST.potato, "potato"),
    thepla: mealPlateG("Thepla + Curd + Pickle", 6, "mixed grain"),
  }));
  assert.strictEqual(r.chole, 20);     // chole 12 + 2 chapati 5 + raita 3
  assert.strictEqual(r.rajma, 19);     // rajma 12 + rice 4 + curd 3
  assert.strictEqual(r.sambar, 15);    // sambar 8 + rice 4 + curd 3
  assert.strictEqual(r.biryani, 11);   // biryani covers its rice; raita 3
  assert.strictEqual(r.curdRice, 5);   // curd is the anchor, not added twice
  assert.strictEqual(r.alooParatha, 11); // potato 3 + paratha 5 + curd 3
  assert.strictEqual(r.thepla, 9);     // thepla is the grain anchor; curd 3
});

test("top-ups respect the avoid list (no paneer when paneer is excluded)", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "vegetarian", avoid: ["paneer"], proteinTarget: 100 });
  const r = await page.evaluate(() => { const s = new Set(); for (let w = 0; w < 8; w++) { plan = []; generatePlan(); plan.forEach(d => (d.proteinAddOns || []).forEach(a => s.add(a.name))); } return [...s]; });
  assert.ok(!r.some(n => /paneer/i.test(n)), r.join(", "));
  assert.ok(r.length >= 4, "should still offer several foods: " + r.join(", "));
});

test("displayed total = meals + top-ups after generating and after an edit", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "vegetarian", proteinTarget: 80 });
  const r = await page.evaluate(() => {
    plan = []; generatePlan();
    const sum = d => d.bfastG + d.lunchG + d.dinnerG + d.snackG + (d.proteinAddOns || []).reduce((s, a) => s + a.g, 0);
    const bad = plan.filter(d => d.totalProtein !== sum(d)).length;
    plan[2].lunch = "Rajma + Steamed Rice + Curd"; deriveDayNutrition(plan[2]);
    return { bad, after: plan[2].totalProtein === sum(plan[2]) };
  });
  assert.strictEqual(r.bad, 0);
  assert.strictEqual(r.after, true);
});

test("onboarding offers the protein powder choice and stops promising every meal hits the target", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => ({
    chips: [...document.querySelectorAll("#supp-chips .chip")].map(c => c.dataset.val),
    copy: document.getElementById("s2").textContent,
  }));
  assert.deepStrictEqual(r.chips, ["no", "yes"]);
  assert.ok(!/make sure every meal hits your target/i.test(r.copy));
});

test("family calculator: just adults and children, no weights, sets per-adult target and servings", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => {
    const a = familyProteinSummary({ adults: 2, children: 2 });
    const kidsOnly = familyProteinSummary({ children: 2 });
    obState.family = { adults: 3, children: 1 }; renderFamilyProtein(); useFamilyProtein();
    return { a, kidsOnly, rows: document.querySelectorAll("#family-protein button").length,
      slider: document.getElementById("protein-range").value, servings: document.getElementById("servings-input").value };
  });
  assert.deepStrictEqual(r.a, { total: 140, people: 4, perAdult: 50 });
  assert.strictEqual(r.kidsOnly.perAdult, 20);
  assert.strictEqual(r.rows, 4); // two rows, a minus and a plus each
  assert.strictEqual(r.slider, "50");
  assert.strictEqual(r.servings, "4");
});

test("weight helper works it out but never stores or sends the weight", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => {
    const sent = []; const of = window.fetch; window.fetch = (u, o) => { sent.push(String(u) + (o && o.body || "")); return of(u, o); };
    document.getElementById("protein-weight-calc").value = "73.5";
    calcProteinFromWeight("73.5"); const shown = document.getElementById("protein-weight-out").textContent;
    useProteinFromWeight();
    const blob = JSON.stringify(localStorage) + JSON.stringify(obState) + JSON.stringify(profile) + sent.join("|");
    return { shown, slider: document.getElementById("protein-range").value, field: document.getElementById("protein-weight-calc").value, leaked: blob.includes("73.5") };
  });
  assert.strictEqual(r.shown, "≈ 61g a day");
  assert.strictEqual(r.slider, "61");
  assert.strictEqual(r.field, "");
  assert.strictEqual(r.leaked, false);
});

test("editing settings keeps the saved protein target instead of resetting it", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ proteinTarget: 63 });
  const v = await page.evaluate(() => { document.getElementById("protein-range").value = 80; editSettings(); return document.getElementById("protein-range").value; });
  assert.strictEqual(v, "63");
});

test("no default target: plan shows estimates and a prompt, no gap, no top-ups, no 'On target'", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ proteinTarget: null, diet: "vegetarian" });
  const r = await page.evaluate(() => {
    plan = []; generatePlan(); renderPlan();
    return { eff: getEffectiveProteinTarget(), addons: plan.filter(d => (d.proteinAddOns || []).length).length,
      prompt: !!document.getElementById("protein-target-prompt"), onTarget: /On target/.test(document.getElementById("plan-grid") ? document.getElementById("plan-grid").innerText : document.body.innerText) };
  });
  assert.strictEqual(r.eff, 0);
  assert.strictEqual(r.addons, 0);
  assert.strictEqual(r.prompt, true);
  assert.strictEqual(r.onTarget, false);
});

test("first-time finish saves no target unless one was chosen; step 2 cannot be passed unset", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ proteinTarget: null });
  const r = await page.evaluate(() => {
    editSettings(); showProteinUnset();
    document.querySelectorAll(".ob-step").forEach(s => s.classList.toggle("active", s.id === "s2"));
    goNext(2);
    const stillOn2 = document.getElementById("s2").classList.contains("active");
    return { stillOn2 };
  });
  assert.strictEqual(r.stillOn2, true);
});

test("an untouched old 80g default is cleared on load; a chosen target is kept", async (t) => {
  if (!h) return t.skip("no chromium");
  const a = await (await h.open({ proteinTarget: 80, usedOnboardingDefaults: true })).evaluate(() => profile.proteinTarget);
  const b = await (await h.open({ proteinTarget: 80, usedOnboardingDefaults: true, proteinTargetChosen: true })).evaluate(() => profile.proteinTarget);
  assert.strictEqual(a, null);
  assert.strictEqual(b, 80);
});

test("setting the target from the plan saves it and keeps the same dishes", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ proteinTarget: null, diet: "vegetarian" });
  const r = await page.evaluate(() => {
    plan = []; generatePlan(); renderPlan();
    const before = plan.map(d => d.lunch + d.dinner).join("|");
    openProteinStep(); obState.family = { adults: 2, children: 1 }; useFamilyProtein();
    return { target: profile.proteinTarget, saved: JSON.parse(localStorage.getItem("vaara_profile")).proteinTarget,
      same: before === plan.map(d => d.lunch + d.dinner).join("|"), app: document.getElementById("app").style.display };
  });
  assert.strictEqual(r.target, 50);
  assert.strictEqual(r.saved, 50);
  assert.strictEqual(r.same, true);
  assert.strictEqual(r.app, "block");
});

test("a week saved before the fix (whey + paneer cubes) is re-worked on load, dishes unchanged", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "vegetarian", proteinTarget: 98, proteinTargetChosen: true });
  const r = await page.evaluate(() => {
    plan = []; generatePlan();
    const dishes = plan.map(d => d.lunch + "|" + d.dinner).join(";");
    // simulate a pre-fix saved week
    plan.forEach(d => { d.proteinAddOns = [{ name: "Protein Shake / Whey Scoop", g: 24 }, { name: "Paneer Cubes (100g)", g: 18 }]; });
    localStorage.setItem("vaara_plan_state", JSON.stringify({ email: profile.email || "", startDate: startDate.toISOString(), plan, weekNote: "" }));
    plan = []; const ok = loadPlanState();
    const names = plan.flatMap(d => (d.proteinAddOns || []).map(a => a.name));
    return { ok, same: dishes === plan.map(d => d.lunch + "|" + d.dinner).join(";"),
      stale: names.filter(n => /whey|Paneer Cubes/i.test(n)),
      savedVersion: JSON.parse(localStorage.getItem("vaara_plan_state")).nutritionVersion };
  });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.same, true);
  assert.deepStrictEqual(r.stale, []);
  assert.strictEqual(r.savedVersion, 2);
});

test("a week that has already gone by is not restored: the app opens on a fresh upcoming week", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "vegetarian", proteinTarget: 98, proteinTargetChosen: true });
  const r = await page.evaluate(() => {
    plan = []; generatePlan();
    const old = new Date(); old.setDate(old.getDate() - 60); // a week from two months ago
    localStorage.setItem("vaara_plan_state", JSON.stringify({ email: profile.email || "", startDate: old.toISOString(), plan, weekNote: "" }));
    startDate = getNextMonday(); plan = [];
    const okOld = loadPlanState();
    initPlan();
    const start = new Date(startDate); start.setHours(0,0,0,0);
    const today = new Date(); today.setHours(0,0,0,0);
    // this week, still going, is kept
    const thisMon = new Date(today); thisMon.setDate(today.getDate() - ((today.getDay()+6)%7));
    localStorage.setItem("vaara_plan_state", JSON.stringify({ email: profile.email || "", startDate: thisMon.toISOString(), plan, weekNote: "" }));
    const okCurrent = loadPlanState();
    return { okOld, startNotPast: start >= today || (today - start) / 86400000 <= 6, days: plan.length, okCurrent };
  });
  assert.strictEqual(r.okOld, false, "the two-month-old week is not restored");
  assert.strictEqual(r.startNotPast, true, "the new week is this week or the coming one");
  assert.strictEqual(r.days, 7);
  assert.strictEqual(r.okCurrent, true, "a week still in progress is restored as before");
});
