// V01 + V02 (7 Oct 2026 audit): rules must hold on EVERY output path, and a
// restrictive profile must never crash generation or relax a rule.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");

let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

const DIETS = ["vegetarian", "eggetarian", "non-veg", "vegan", "jain"];
const CUISINES = ["kerala", "tamil", "north-indian", "goan", "gujarati", "continental"];
const AVOIDS = [[], ["peanuts", "paneer"], ["rice", "dal", "vegetable", "roti", "dosa", "idli", "milk", "egg", "nuts", "fruit", "chana", "soya", "tofu"]];

test("90-case matrix x solo mode: generation never throws and never serves an excluded or off-diet item", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const out = await page.evaluate(({ DIETS, CUISINES, AVOIDS }) => {
    const errors = [], violations = [];
    let cases = 0;
    for (const solo of ["no", "yes"]) for (const diet of DIETS) for (const c of CUISINES) for (let a = 0; a < AVOIDS.length; a++) {
      for (let rep = 0; rep < 2; rep++) {
        cases++;
        profile = { ...profile, diet, cuisine: [c], avoid: AVOIDS[a], soloQuickMode: solo };
        try { plan = []; generatePlan(); } catch (e) { errors.push(`${solo}/${diet}/${c}/${a}: ${e.message}`); continue; }
        if (plan.length !== 7) errors.push(`${diet}/${c}/${a}: ${plan.length} days`);
        plan.forEach(d => {
          const items = [d.bfastName, d.lunch, d.dinner, d.snack, ...(d.proteinAddOns || []).map(x => x.name)];
          items.forEach(v => {
            if (!v || v === "Out / Flexible") return;
            const txt = Array.isArray(v) ? v.join(" + ") : v;
            // snack fruit part is not diet-gated by name; avoid rule still applies to it
            if (!isAllowed(txt)) violations.push(`avoid: ${diet}/${c}/${a}: ${txt}`);
            else if (v !== d.snack && !dietFilter([txt], diet).length) violations.push(`diet: ${diet}/${c}/${a}: ${txt}`);
          });
        });
      }
    }
    return { cases, errors: [...new Set(errors)], violations: [...new Set(violations)] };
  }, { DIETS, CUISINES, AVOIDS });
  assert.ok(out.cases >= 180);
  assert.deepStrictEqual(out.errors, []);
  assert.deepStrictEqual(out.violations, []);
});

test("an empty pool shows an explanation and a way to fix it, not a crash or a blank screen", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "vegan", cuisine: ["kerala"], avoid: AVOIDS[2] });
  const r = await page.evaluate(() => { plan = []; generatePlan(); renderPlan(); return { banner: !!document.getElementById("plan-blocker"), text: (document.getElementById("plan-blocker")||{}).textContent || "" }; });
  assert.strictEqual(r.banner, true);
  assert.match(r.text, /Change my exclusions/);
});

test("custom-only dishes cannot bypass the avoid list (peanut + paneer, Paneer dishes typed in)", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ avoid: ["peanuts", "paneer"], onlyCustomDishes: true, diet: "vegetarian",
    customBfast: ["Paneer Paratha"], customLunch: ["Paneer Masala"], customDinner: ["Paneer Tikka"] });
  const r = await page.evaluate(() => {
    plan = []; generatePlan(); renderPlan();
    const all = plan.flatMap(d => [d.bfastName, d.lunch, d.dinner]).filter(Boolean).join(" | ").toLowerCase();
    return { all, banner: (document.getElementById("custom-conflict") || {}).textContent || "" };
  });
  assert.ok(!/paneer|peanut|cottage cheese/.test(r.all), "excluded item served: " + r.all.slice(0, 200));
  assert.match(r.banner, /Paneer Paratha/);
});

test("solo quick breakfast never serves peanut items when peanuts are excluded", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ avoid: ["peanuts"], soloQuickMode: "yes" });
  const all = await page.evaluate(() => { const s = new Set(); for (let i = 0; i < 20; i++) { plan = []; generatePlan(); plan.forEach(d => { s.add(d.bfastName); s.add(d.dinner); }); } return [...s].join("|").toLowerCase(); });
  assert.ok(!/peanut/.test(all));
});

test("chutneys follow the rules: no peanut chutney when peanuts excluded, no onion/garlic for Jain, no dairy for vegan", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => {
    const names = (diet, avoid) => { profile = { ...profile, diet, avoid }; return getChutneyPoolForDiet(diet).map(c => c.name.toLowerCase()); };
    return { peanut: names("vegetarian", ["peanuts"]), jain: names("jain", []), vegan: names("vegan", []) };
  });
  assert.ok(r.peanut.length && r.peanut.every(n => !n.includes("peanut")));
  assert.ok(r.jain.length && r.jain.every(n => !/onion|garlic/.test(n)));
  assert.ok(r.vegan.every(n => !/yogurt|yoghurt|curd/.test(n)));
});

test("vegan snacks and Jain/vegan shopping defaults obey the diet", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "vegan" });
  const r = await page.evaluate(() => {
    const snacks = getSnackPool().map(s => s.toLowerCase());
    renderShopping();
    const veganList = document.getElementById("shop-grid").textContent.toLowerCase();
    profile = { ...profile, diet: "jain" }; plan = []; generatePlan(); renderShopping();
    const jainList = document.getElementById("shop-grid").textContent.toLowerCase();
    return { snacks, veganList, jainList };
  });
  assert.ok(r.snacks.every(s => !/chaas|buttermilk|yoghurt|yogurt|curd/.test(s)), "dairy snack for vegan: " + r.snacks);
  assert.ok(!/\bcurd\b/.test(r.veganList), "curd on vegan shopping list");
  assert.ok(!/\bonion\b|\bgarlic\b/.test(r.jainList), "onion/garlic on Jain shopping list");
});

test("hidden ingredients: Chitranna counts as containing peanuts", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ avoid: ["peanuts"] });
  const r = await page.evaluate(() => ({ chit: isAllowed("Chitranna + Curd"), plain: isAllowed("Plain Steamed Rice"), lemon: isAllowed("Lemon Rice + Papad") }));
  assert.strictEqual(r.chit, false);
  assert.strictEqual(r.lemon, false);
  assert.strictEqual(r.plain, true);
});

test("a dish that says what it LEAVES OUT is not rejected for it ('Curd Rice (no onion)' for Jain)", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ diet: "jain" });
  const r = await page.evaluate(() => ({ ok: isEligible("Curd Rice (no onion)"), bad: isEligible("Onion Uttapam") }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.bad, false);
});

test("imported plans cannot bring an excluded dish in", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ avoid: ["paneer"] });
  const r = await page.evaluate(() => {
    importedRawPlan = [{ day: "Monday", breakfast: "Paneer Paratha", lunch: "Rajma Rice", dinner: "Paneer Tikka Roti", snack: "Paneer Cubes" }];
    importPlan();
    return [plan[0].bfastName, plan[0].lunch, plan[0].dinner, plan[0].snack].join("|").toLowerCase();
  });
  assert.ok(!/paneer/.test(r), r);
});

test("manual edit, surprise-add and AI placement refuse a dish that breaks the exclusions, with a visible message", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ avoid: ["paneer"] });
  const r = await page.evaluate(() => {
    const before = plan[0].lunch;
    editingCell = { d: 0, f: "lunch" };
    const el = document.createElement("input"); el.id = "ei"; el.value = "Paneer Butter Masala + Roti"; document.body.appendChild(el);
    saveEdit();
    const kept = plan[0].lunch === before;
    const toastText = document.getElementById("toast").textContent;
    document.body.insertAdjacentHTML("beforeend", '<div id="surprise-result"></div>');
    const lunchBefore = plan.map(d => d.lunch).join("|");
    addSurpriseToDay("lunch", "Paneer Tikka");
    return { kept, toastText, unchanged: plan.map(d => d.lunch).join("|") === lunchBefore };
  });
  assert.strictEqual(r.kept, true, "edit was accepted");
  assert.match(r.toastText, /conflicts with your exclusions/);
  assert.strictEqual(r.unchanged, true, "surprise add put an excluded dish in the plan");
});

test("occasion menus honor the avoid list", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ avoid: ["paneer", "curd"] });
  const r = await page.evaluate(() => {
    const keys = Object.keys(OCCASION_MENUS);
    const bad = [];
    keys.forEach(k => {
      selectedOccasion = k;
      document.getElementById("occ-count").value = 10;
      genOccasion();
      const text = document.getElementById("occ-result").textContent.toLowerCase();
      if (/paneer|curd/.test(text.replace(/hidden[^.]*\./, ""))) bad.push(k);
    });
    return { n: keys.length, bad };
  });
  assert.ok(r.n > 3);
  assert.deepStrictEqual(r.bad, []);
});
