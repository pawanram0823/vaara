// Protein simulation: how Vaara closes the protein gap across diets, cuisines and targets.
// Usage: node scripts/protein-sim.js [weeksPerCase]
const { start } = require("../tests/_harness");
(async () => {
  const W = parseInt(process.argv[2] || "6");
  const h = await start(); if (!h) { console.log("no chromium"); process.exit(1); }
  const page = await h.open();
  const out = await page.evaluate(({ W }) => {
    const DIETS = ["vegetarian", "eggetarian", "jain", "vegan", "non-veg"];
    const CUISINES = ["south-indian", "north-indian", "kerala", "tamil", "gujarati", "bengali", "maharashtrian"];
    const TARGETS = [50, 60, 80, 100];
    const rows = [];
    for (const diet of DIETS) for (const target of TARGETS) {
      let sattuSouth = 0, paneerDays = 0, days = 0, supp = 0, anyAdd = 0, meals = 0, total = 0, sameAsYesterday = 0, addCount = {}, maxRepeat = 0, met = 0;
      for (const c of CUISINES) for (let w = 0; w < W; w++) {
        profile = { ...profile, diet, cuisine: [c], avoid: [], proteinTarget: target };
        try { localStorage.clear(); } catch (e) {}
        plan = []; generatePlan();
        const eff = getEffectiveProteinTarget();
        let prev = "", weekCount = {};
        plan.forEach(d => {
          days++;
          const a = (d.proteinAddOns || []).map(x => x.name);
          if (a.length) anyAdd++;
          if (a.some(n => /paneer/i.test(n))) paneerDays++;
          if (a.some(n => /sattu/i.test(n)) && /south|kerala|tamil/.test(c)) sattuSouth++;
          if (a.some(n => /whey|protein shake|protein powder/i.test(n))) supp++;
          a.forEach(n => { addCount[n] = (addCount[n] || 0) + 1; weekCount[n] = (weekCount[n] || 0) + 1; });
          const key = a.slice().sort().join("+");
          if (key && key === prev) sameAsYesterday++;
          prev = key;
          const addG = (d.proteinAddOns || []).reduce((s, x) => s + x.g, 0);
          meals += (d.totalProtein || 0) - addG; total += d.totalProtein || 0;
          if ((d.totalProtein || 0) >= eff) met++;
        });
        Object.values(weekCount).forEach(v => { if (v > maxRepeat) maxRepeat = v; });
      }
      const top = Object.entries(addCount).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, v]) => `${n} ${Math.round(100 * v / days)}%`).join("; ");
      rows.push({ diet, target, eff: Math.round(target * 0.95), days, mealsAvg: +(meals / days).toFixed(1), totalAvg: +(total / days).toFixed(1),
        addonDays: Math.round(100 * anyAdd / days) + "%", supplementDays: Math.round(100 * supp / days) + "%",
        sameTopUpAsYesterday: Math.round(100 * sameAsYesterday / days) + "%", maxSameTopUpInAWeek: maxRepeat, metTarget: Math.round(100 * met / days) + "%", paneerTopUpDays: Math.round(100*paneerDays/days)+"%", sattuInSouth: sattuSouth, top });
    }
    return rows;
  }, { W });
  console.table(out.map(({ top, ...r }) => r));
  out.forEach(r => console.log(`${r.diet}/${r.target}: ${r.top}`));
  await h.close();
})();
