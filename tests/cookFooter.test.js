// Cook messages carry one line back to Vaara; arrivals from it are counted.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");
let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

test("weekly and daily cook messages end with the Vaara line, in every language", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({}, { time: "2026-10-14T09:00:00+05:30" });
  const r = await page.evaluate(() => {
    const out = [];
    for (const lang of ["english", "hindi", "kannada", "tamil"]) {
      cookLang = lang;
      startDate = mondayOfWeek(new Date()); plan = []; generatePlan();
      cookFormat = "week"; renderCook(); out.push(document.getElementById("cook-output").textContent);
      cookFormat = "today"; renderCook(); out.push(document.getElementById("cook-output").textContent);
    }
    return out;
  });
  r.forEach(m => assert.ok(m.trim().endsWith("Planned with Vaara · getvaara.com/?r=cook"), m.slice(-80)));
});

test("a visit from the cook link is counted and remembered for the first plan", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => {
    const ev = []; const orig = trackEvent; trackEvent = (n, p) => { ev.push([n, p]); };
    localStorage.removeItem("vaara_ref");
    history.replaceState(null, "", "/?r=cook"); captureReferral();
    plan = []; generatePlan();
    trackEvent = orig;
    return { ev, ref: localStorage.getItem("vaara_ref"), url: location.search };
  });
  assert.ok(r.ev.some(([n, p]) => n === "referral_visit" && p.source === "cook_message"));
  assert.ok(r.ev.some(([n, p]) => n === "plan_generated" && p.ref === "cook_message"));
  assert.strictEqual(r.ref, "cook_message");
  assert.strictEqual(r.url, "");
});
