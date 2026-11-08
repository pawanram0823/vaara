// The household box answers with a "Here's what I understood" card: one line per thing it heard,
// each with Undo. Proven in the real page, with the real parser, and a stubbed assistant.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");

let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

async function fill(page, text, assistant) {
  await page.route("**/parse-household", r => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(assistant) }));
  await page.evaluate(t => { document.getElementById("ob-household-description").value = t; }, text);
  await page.evaluate(() => fillHouseholdFromDescription());
  await page.waitForFunction(() => document.getElementById("ob-household-fill-btn").disabled === false);
}
const rows = page => page.evaluate(() => [...document.querySelectorAll("#ob-household-fill-status .hh-row")].map(r => ({
  label: r.querySelector(".hh-label").textContent, off: r.classList.contains("off"), btn: r.querySelector(".hh-undo").textContent })));
const tap = (page, sel) => page.evaluate(s => document.querySelector(s).click(), sel);

test("a full sentence shows one ticked line per thing it heard", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await fill(page, "Smoothie every day for breakfast. We're vegetarian and love Tamil food.", { diet: ["veg"], cuisine: ["tamil"], avoid: [] });
  const r = await rows(page);
  assert.deepStrictEqual(r.map(x => x.label), ["Vegetarian", "Tamil food", "Smoothie for breakfast"]);
  assert.ok(r.every(x => !x.off && x.btn === "Undo"));
  assert.ok(!(await page.textContent("#ob-household-fill-status")).includes("Couldn't"), "no failure message when it understood");
  assert.deepStrictEqual(page.__errors, []);
});

test("a rule typed on its own is a success, not 'couldn't catch that'", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await fill(page, "smoothie every day for breakfast", { diet: [], cuisine: [], avoid: [] });
  assert.deepStrictEqual((await rows(page)).map(x => x.label), ["Smoothie for breakfast"]);
  assert.ok(!(await page.textContent("#ob-household-fill-status")).includes("Couldn't"));
  assert.deepStrictEqual(page.__errors, []);
});

test("nothing recognised still says so plainly", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await fill(page, "hello there", { diet: [], cuisine: [], avoid: [] });
  assert.strictEqual((await rows(page)).length, 0);
  assert.match(await page.textContent("#ob-household-fill-status"), /Couldn't quite catch that/);
});

test("something asked for daily that nothing knows is named, not dropped", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await fill(page, "smoothie daily and quinoa bowl every day", { diet: ["veg"], cuisine: [], avoid: [] });
  assert.match(await page.textContent("#ob-household-fill-status .hh-warn"), /quinoa bowl/);
});

test("Undo on a rule changes the saved plan rules, and Add back restores it", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const text = "smoothie every day for breakfast, chapati daily";
  await fill(page, text, { diet: [], cuisine: [], avoid: [] });
  const saved = () => page.evaluate(tx => { const r = parseDailyRules(tx, Array.from(obRuleOff)); return { smoothie: r.smoothieBreakfast, chapati: r.chapati }; }, text);
  assert.deepStrictEqual(await saved(), { smoothie: true, chapati: true });
  await tap(page, '.hh-row[data-id="smoothieBreakfast"] .hh-undo');
  assert.deepStrictEqual(await saved(), { smoothie: false, chapati: true }, "only the undone rule is off");
  const r = await rows(page);
  assert.deepStrictEqual(r.map(x => [x.label, x.off, x.btn]), [["Smoothie for breakfast", true, "Add back"], ["Chapati at dinner", false, "Undo"]]);
  await tap(page, '.hh-row[data-id="smoothieBreakfast"] .hh-undo');
  assert.deepStrictEqual(await saved(), { smoothie: true, chapati: true });
  assert.deepStrictEqual(page.__errors, []);
});

test("Undo on diet and cuisine does what clicking the visible box would", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await fill(page, "vegetarian, Tamil food", { diet: ["veg"], cuisine: ["tamil"], avoid: [] });
  assert.strictEqual(await page.evaluate(() => document.getElementById("diet-veg").checked), true);
  const chipOn = () => page.evaluate(() => document.querySelector('#cuisine-chips .chip[data-val="tamil"]').classList.contains("on"));
  assert.strictEqual(await chipOn(), true);
  await tap(page, '.hh-row[data-kind="diet"] .hh-undo');
  await tap(page, '.hh-row[data-kind="cuisine"] .hh-undo');
  assert.strictEqual(await page.evaluate(() => document.getElementById("diet-veg").checked), false);
  assert.strictEqual(await chipOn(), false);
  await tap(page, '.hh-row[data-kind="cuisine"] .hh-undo');
  assert.strictEqual(await chipOn(), true, "Add back turns it on again");
});

test("Undo on a 'never eat' term removes only that term from the field", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await page.evaluate(() => { document.getElementById("ob-av").value = "mushroom"; });
  await fill(page, "avoid peanuts and brinjal", { diet: ["veg"], cuisine: [], avoid: ["peanuts", "brinjal"] });
  assert.strictEqual(await page.evaluate(() => document.getElementById("ob-av").value), "mushroom, peanuts, brinjal");
  await tap(page, '.hh-row[data-kind="avoid"][data-id="peanuts"] .hh-undo');
  assert.strictEqual(await page.evaluate(() => document.getElementById("ob-av").value), "mushroom, brinjal");
  await tap(page, '.hh-row[data-kind="avoid"][data-id="peanuts"] .hh-undo');
  assert.ok((await page.evaluate(() => document.getElementById("ob-av").value)).includes("peanuts"));
});

test("text from the assistant is shown as text, never as markup", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await fill(page, "avoid stuff", { diet: ["veg"], cuisine: [], avoid: ['<img src=x onerror="window.__pwn=1">'] });
  await page.waitForTimeout(200);
  assert.strictEqual(await page.evaluate(() => window.__pwn), undefined);
  assert.strictEqual(await page.evaluate(() => document.querySelectorAll("#ob-household-fill-status img").length), 0);
  assert.deepStrictEqual(page.__errors, []);
});

test("editing the description clears the card and the Undo choices", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await fill(page, "smoothie daily", { diet: [], cuisine: [], avoid: [] });
  await tap(page, '.hh-row[data-id="smoothieBreakfast"] .hh-undo');
  assert.strictEqual(await page.evaluate(() => obRuleOff.size), 1);
  await page.evaluate(() => resetHouseholdFillStatus());
  assert.strictEqual(await page.evaluate(() => obRuleOff.size), 0);
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.getElementById("ob-household-fill-status")).display), "none");
});

test("when the assistant can't be reached it still says so, and rules typed are kept", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await page.route("**/parse-household", r => r.abort());
  await page.evaluate(() => { document.getElementById("ob-household-description").value = "smoothie daily"; });
  await page.evaluate(() => fillHouseholdFromDescription());
  await page.waitForFunction(() => document.getElementById("ob-household-fill-btn").disabled === false);
  assert.match(await page.textContent("#ob-household-fill-status"), /Couldn't reach the assistant/);
  assert.strictEqual(await page.evaluate(() => parseDailyRules(document.getElementById("ob-household-description").value, Array.from(obRuleOff)).smoothieBreakfast), true);
});

test("without an off list the parser behaves exactly as before", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => { const a = parseDailyRules("smoothie daily, chapati daily, no rice, idli every day"); const b = parseDailyRules("smoothie daily, chapati daily, no rice, idli every day", []); return { a: a.labels, b: b.labels, e: a.entries.map(x => x.id) }; });
  assert.deepStrictEqual(r.a, r.b);
  assert.deepStrictEqual(r.a, ["Smoothie for breakfast", "Chapati at dinner", "Idli daily", "No rice"]);
  assert.deepStrictEqual(r.e, ["smoothieBreakfast", "chapati", "item:idli", "neg:rice"]);
});

test("finishing signup saves the plan rules with the Undo choices applied", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const text = "smoothie every day for breakfast, chapati daily";
  await fill(page, text, { diet: [], cuisine: [], avoid: [] });
  await tap(page, '.hh-row[data-id="smoothieBreakfast"] .hh-undo');
  const saved = await page.evaluate(() => {
    isGuestFlow = true; document.getElementById("ob-tnc").checked = true;
    try { finish(); } catch (e) { return { threw: String(e) }; }
    return { rules: profile && profile.dailyRules ? { smoothie: profile.dailyRules.smoothieBreakfast, chapati: profile.dailyRules.chapati } : null };
  });
  assert.deepStrictEqual(saved, { rules: { smoothie: false, chapati: true } });
});

// ---- meals a household does not want planned ("skip lunch", "dinner is sorted") ----
const skips = (page, text) => page.evaluate(t => parseSkippedMeals(t), text);

test("skipped meals are recognised from natural phrasing, and 'don't skip' is not a skip", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  assert.deepStrictEqual(await skips(page, "skip breakfast"), ["breakfast"]);
  assert.deepStrictEqual(await skips(page, "I don't need lunch planned"), ["lunch"]);
  assert.deepStrictEqual(await skips(page, "no need to plan dinner"), ["dinner"]);
  assert.deepStrictEqual(await skips(page, "Breakfast is sorted, dinner is taken care of"), ["breakfast", "dinner"]);
  assert.deepStrictEqual(await skips(page, "we don't worry about breakfast"), ["breakfast"]);
  assert.deepStrictEqual(await skips(page, "Don't skip dinner please"), []);
  assert.deepStrictEqual(await skips(page, "smoothie daily, vegetarian"), []);
  assert.deepStrictEqual(await skips(page, "no rice, no bread"), []);
});

test("'skip breakfast' turns the breakfast card off, shows a line, and Undo turns it back on", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const on = m => page.evaluate(x => document.querySelector(`.meal-card[data-val="${x}"]`).classList.contains("on"), m);
  await page.evaluate(() => { obState.meals = [...document.querySelectorAll(".meal-card.on")].map(m => m.dataset.val); });
  await fill(page, "Smoothie daily, I don't need lunch planned", { diet: [], cuisine: [], avoid: [] });
  assert.deepStrictEqual((await rows(page)).map(x => x.label), ["Smoothie for breakfast", "Not planning lunch"]);
  assert.strictEqual(await on("lunch"), false);
  assert.strictEqual(await on("dinner"), true);
  assert.deepStrictEqual(await page.evaluate(() => obState.meals), ["breakfast", "dinner"]);
  await tap(page, '.hh-row[data-kind="meal"] .hh-undo');
  assert.strictEqual(await on("lunch"), true, "Undo puts the meal back");
  assert.deepStrictEqual(await page.evaluate(() => obState.meals), ["breakfast", "lunch", "dinner"]);
  await tap(page, '.hh-row[data-kind="meal"] .hh-undo');
  assert.strictEqual(await on("lunch"), false, "Add back skips it again");
});

test("it never skips every meal: at least one stays on, and the card says so", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await fill(page, "no breakfast, no lunch, no dinner", { diet: [], cuisine: [], avoid: [] });
  const states = await page.evaluate(() => ["breakfast", "lunch", "dinner"].map(m => document.querySelector(`.meal-card[data-val="${m}"]`).classList.contains("on")));
  assert.deepStrictEqual(states, [false, false, true], "dinner is kept");
  assert.match(await page.textContent("#ob-household-fill-status .hh-warn"), /I kept dinner on/);
});

test("the plan really leaves a skipped meal out", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open({ meals: ["breakfast", "dinner"] });
  const out = await page.evaluate(() => { generatePlan(); return plan.map(d => ({ b: !!d.bfastName, l: !!(d.lunch && d.lunch.length), d: !!d.dinner })); });
  assert.ok(out.every(d => d.b && !d.l && d.d), JSON.stringify(out));
});

test("a skipped meal alone is understood, not an error; a skipped meal already off is not flipped back on", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  await page.evaluate(() => togMeal(document.querySelector('.meal-card[data-val="lunch"]'))); // lunch already off
  await fill(page, "skip lunch", { diet: [], cuisine: [], avoid: [] });
  assert.ok(!(await page.textContent("#ob-household-fill-status")).includes("Couldn't"));
  assert.strictEqual(await page.evaluate(() => document.querySelector('.meal-card[data-val="lunch"]').classList.contains("on")), false);
});
