// "Veggies to cut": suggested by the model, approved by the person, then carried into the
// reminder and the message to the cook. The model call is stubbed, so this proves Vaara's
// own handling (validation, approval, staleness, what gets sent), NOT that the model names
// the right vegetables for a real dish.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("node:module");
const { start } = require("./_harness");

const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "@netlify/blobs") return { getStore: () => ({}) };
  if (request === "web-push") return {};
  return realLoad.call(this, request, ...rest);
};
const { cleanVeg, cleanDishes } = require("../netlify/functions/plan-veggies.js");
const { buildPlanRecord, cleanVegList } = require("../netlify/functions/push-plan-sync.js");
const { buildMessage } = require("../netlify/functions/send-push-reminders.js");
test.after(() => { Module._load = realLoad; });

test("model output is cleaned: junk dropped, capped, deduped, only asked-for dishes", () => {
  const out = cleanVeg({ veg: { "Sambar": ["onion", "Onion", "  tomato ", 7, null, "<b>x</b>", "a".repeat(50)], "Ghost": ["x"] } }, ["Sambar", "Smoothie"]);
  assert.deepStrictEqual(Object.keys(out), ["Sambar", "Smoothie"]);
  assert.strictEqual(out.Sambar[0], "Onion");
  assert.strictEqual(out.Sambar[1], "Tomato");
  assert.ok(out.Sambar.every(v => v.length <= 30 && !/[<>]/.test(v)));
  assert.deepStrictEqual(out.Smoothie, []);
  assert.deepStrictEqual(cleanVeg(null, ["A"]), { A: [] });
  assert.strictEqual(cleanVeg({ veg: { A: Array.from({ length: 20 }, (_, i) => "veg" + i) } }, ["A"]).A.length, 8);
});

test("dish list is deduped and capped", () => {
  assert.deepStrictEqual(cleanDishes(["a", "a", " b ", 3, ""]), ["a", "b"]);
  assert.strictEqual(cleanDishes(Array.from({ length: 50 }, (_, i) => "d" + i)).length, 24);
  assert.deepStrictEqual(cleanDishes("x"), []);
});

test("plan sync keeps an approved veg list per day and drops bad entries", () => {
  const r = buildPlanRecord({ reminder: { on: true, time: "07:00" }, days: [{ date: "2026-11-09", bfast: "Smoothie", veg: ["Onion", "onion", 5, "Beans"] }, { date: "2026-11-10" }] });
  assert.deepStrictEqual(r.days[0].veg, ["Onion", "Beans"]);
  assert.deepStrictEqual(r.days[1].veg, []);
  assert.strictEqual(cleanVegList("nope").length, 0);
});

test("reminder names the veggies when approved, and falls back to the old message when not", () => {
  const rec = (veg) => ({ reminder: { time: "07:00" }, days: [{ date: "2026-11-09", bfast: "Smoothie", lunch: "Sambar", dinner: "", veg }] });
  const now = new Date("2026-11-09T01:40:00Z"); // 07:10 IST
  const m = buildMessage(rec(["Onion", "Beans"]), now);
  assert.strictEqual(m.title, "Veggies to cut today");
  assert.ok(m.body.includes("Onion, Beans") && !m.body.includes("—"));
  const old = buildMessage(rec([]), now);
  assert.ok(old.body.includes("Sambar") && old.title.includes("plan"));
});

let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

test("card: suggest, remove one, approve; today's cook message includes it; changed dish drops it", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({}, { time: "2026-11-09T09:00:00+05:30" });
  await page.route("**/.netlify/functions/plan-veggies", async (route) => {
    const dishes = JSON.parse(route.request().postData()).dishes;
    const veg = {}; dishes.forEach(d => { veg[d] = ["Onion", "Tomato", "Beans"]; });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ veg }) });
  });

  await page.evaluate(() => { startDate = mondayOfWeek(new Date()); plan = []; generatePlan(); switchTab("cook"); document.getElementById("cook-india").style.display = "block"; });
  await page.evaluate(() => loadVeggies());
  await page.waitForSelector("#veg-list .chip");
  const before = await page.locator("#veg-list .chip.on").count();
  assert.ok(before > 3, "chips shown");
  // Nothing is stored until approval
  assert.strictEqual(await page.evaluate(() => !!(profile.cook && profile.cook.veg)), false);

  // remove the first suggested vegetable of the first day, then approve
  await page.locator("#veg-list .chip.on").first().click();
  assert.strictEqual(await page.locator("#veg-list .chip.on").count(), before - 1);
  await page.evaluate(() => {
    // pretend the reminder is on and push is allowed, so doReminderSync would run
    profile.cook = profile.cook || {}; profile.cook.reminder = { on: true, time: "07:00" };
  });
  await page.locator("#veg-list .chip", { hasText: "Looks right, approve" }).click();

  const state = await page.evaluate(() => {
    const todayKey = localDateStr(new Date());
    const idx = resolveTodayIndex(startDate, new Date());
    return { todayKey, idx, veg: profile.cook.veg[todayKey], approvedToday: approvedVegFor(todayKey, plan[idx]), saved: JSON.parse(localStorage.getItem("vaara_profile")).cook.veg[todayKey] };
  });
  assert.ok(Array.isArray(state.veg) && state.veg.length >= 1);
  assert.deepStrictEqual(state.approvedToday, state.veg);
  assert.deepStrictEqual(state.saved, state.veg);

  // today's message to the cook includes the approved vegetables
  const msg = await page.evaluate(() => { cookLang = "english"; cookFormat = "today"; renderCook(); return document.getElementById("cook-output").textContent; });
  assert.ok(msg.includes("Vegetables to cut today:") && msg.includes(state.veg[0]));

  // change a dish: the approved list must stop applying
  const stale = await page.evaluate(() => {
    const idx = resolveTodayIndex(startDate, new Date());
    plan[idx].lunch = "Totally Different Dish";
    return approvedVegFor(localDateStr(new Date()), plan[idx]);
  });
  assert.deepStrictEqual(stale, []);
  const msg2 = await page.evaluate(() => { renderCook(); return document.getElementById("cook-output").textContent; });
  assert.ok(!msg2.includes("Vegetables to cut today:"));
  assert.deepStrictEqual(page.__errors, []);
});

test("a failed suggestion leaves nothing stored and says so", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({}, { time: "2026-11-09T09:00:00+05:30" });
  await page.route("**/.netlify/functions/plan-veggies", route => route.fulfill({ status: 502, body: "{}" }));
  await page.evaluate(() => { startDate = mondayOfWeek(new Date()); plan = []; generatePlan(); });
  await page.evaluate(() => loadVeggies());
  await page.waitForFunction(() => /Couldn't get the list/.test(document.getElementById("veg-status").textContent));
  assert.strictEqual(await page.evaluate(() => !!(profile.cook && profile.cook.veg)), false);
  assert.strictEqual(await page.locator("#veg-list .chip").count(), 0);
});

test("reminder card is first on Send to Cook, time is always visible and changeable", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({}, { time: "2026-11-09T09:00:00+05:30" });
  await page.evaluate(() => { switchTab("cook"); document.getElementById("cook-india").style.display = "block"; renderReminderUI(); });
  const order = await page.evaluate(() => Array.from(document.querySelectorAll("#cook-india > .cook-card")).slice(0, 3).map(c => c.id || c.querySelector(".cook-title").textContent));
  assert.deepStrictEqual(order, ["cook-reminder-card", "cook-veg-card", "Send Plan to Your Cook"]);
  const sel = page.locator("#rem-time");
  assert.ok(await sel.isVisible(), "time visible while reminder is off");
  assert.strictEqual(await sel.inputValue(), "07:00");
  assert.match(await page.textContent("#rem-on-chip"), /Turn on reminder/);
  assert.strictEqual(await sel.locator("option").count(), 24);   // whole hours only
  assert.ok(!(await sel.locator("option").allTextContents()).some(t => !/:00 (AM|PM)$/.test(t)));
  await sel.selectOption("06:00");
  const prefs = await page.evaluate(() => getReminderPrefs());
  assert.deepStrictEqual(prefs, { on: false, time: "06:00" });
  assert.strictEqual(await sel.inputValue(), "06:00");
  await page.evaluate(() => saveReminderTime("06:45"));          // not a whole hour: keeps the last good time
  assert.strictEqual(await page.evaluate(() => getReminderPrefs().time), "06:00");
  // a time saved before whole hours shows as the hour it really arrives
  await page.evaluate(() => { profile.cook.reminder.time = "06:45"; renderReminderUI(); });
  assert.strictEqual(await sel.inputValue(), "07:00");
  await page.evaluate(() => { profile.cook.reminder.time = "23:30"; renderReminderUI(); });
  assert.strictEqual(await sel.inputValue(), "00:00");
  assert.deepStrictEqual(page.__errors, []);
});

test("turning on is only reported as on if the server saved it", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({}, { time: "2026-11-09T09:00:00+05:30" });
  await page.evaluate(() => { switchTab("cook"); document.getElementById("cook-india").style.display = "block"; renderReminderUI(); });
  // push allowed, but the save fails: must end up OFF, with the chip saying so
  await page.evaluate(async () => { ensurePushSubscription = async () => ({}); doReminderSync = async () => false; await toggleCookReminder(); });
  assert.strictEqual(await page.evaluate(() => getReminderPrefs().on), false);
  assert.match(await page.textContent("#rem-on-chip"), /Turn on reminder/);
  // and when the save works, it is on
  await page.evaluate(async () => { doReminderSync = async () => true; await toggleCookReminder(); });
  assert.strictEqual(await page.evaluate(() => getReminderPrefs().on), true);
  assert.match(await page.textContent("#rem-on-chip"), /Reminder on/);
});
