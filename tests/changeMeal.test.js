// "Change this" on a meal: say what you want (typed or spoken), get ONE dish, accept or retry.
// The dish generator is stubbed, so this proves Vaara's own handling (nothing changes until Use this,
// retries avoid earlier picks, exclusions are enforced, failures change nothing, protein never blocks).
// It does NOT prove the real generator suggests good dishes.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");
let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

async function setup(overrides = {}) {
  const page = await h.open(overrides, { time: "2026-11-09T09:00:00+05:30" });
  const calls = [];
  let reply = () => ({ status: 200, body: { dish: "Curd Rice", why: "Rice based and light." } });
  await page.route("**/.netlify/functions/surprise", async (route) => {
    calls.push(JSON.parse(route.request().postData()));
    const r = reply(calls.length);
    await route.fulfill({ status: r.status, contentType: "application/json", body: JSON.stringify(r.body) });
  });
  await page.evaluate(() => { startDate = mondayOfWeek(new Date()); plan = []; generatePlan(); renderPlan(); switchTab("plan"); });
  return { page, calls, setReply: (f) => { reply = f; } };
}
const dinnerBtn = (page, i = 0) => page.locator("#card-" + i + " .mb", { hasText: "Dinner" }).locator("text=Change this");

test("every unlocked meal has Change this, a locked day does not", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup();
  assert.ok(await dinnerBtn(page).count() === 1);
  await page.evaluate(() => { plan[1].locked = true; renderPlan(); });
  assert.strictEqual(await dinnerBtn(page, 1).count(), 0);
});

test("type, find, nothing changes until Use this; Try another avoids earlier picks; Use this applies it", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls, setReply } = await setup();
  const before = await page.evaluate(() => plan[0].dinner);
  await dinnerBtn(page).click();
  assert.ok(await page.locator("#cm-input").isVisible());
  assert.ok(await page.locator("#cm-mic").isVisible());
  await page.fill("#cm-input", "rice based");
  await page.locator("#card-0 button", { hasText: /^Find a dinner$/ }).click();
  await page.waitForSelector("#card-0 >> text=Curd Rice");
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].mode, "craving");
  assert.match(calls[0].prompt, /dinner/i);
  assert.match(calls[0].prompt, /rice based/);
  assert.ok(calls[0].avoid.includes(before), "the dish already there is never offered again");
  assert.strictEqual(await page.evaluate(() => plan[0].dinner), before, "plan unchanged until Use this");

  setReply(() => ({ status: 200, body: { dish: "Lemon Rice", why: "Also rice based." } }));
  await page.locator("#card-0 button", { hasText: "Try another" }).click();
  await page.waitForSelector("#card-0 >> text=Lemon Rice");
  assert.ok(calls[1].avoid.includes("Curd Rice") && calls[1].avoid.includes(before));

  await page.locator("#card-0 button", { hasText: "Use this" }).click();
  const after = await page.evaluate(() => ({ dinner: plan[0].dinner, prot: plan[0].dinnerProtein, open: !!changingCell, total: plan[0].totalProtein, saved: JSON.parse(localStorage.getItem("vaara_plan_state") || "null") }));
  assert.strictEqual(after.dinner, "Lemon Rice");
  assert.strictEqual(after.prot, "custom");
  assert.strictEqual(after.open, false);
  assert.ok(typeof after.total === "number", "day numbers were recalculated, never blocked");
  assert.deepStrictEqual(page.__errors, []);
});

test("a dish that breaks her exclusions is not offered", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, setReply } = await setup({ avoid: ["paneer"] });
  setReply(() => ({ status: 200, body: { dish: "Paneer Butter Masala", why: "x" } }));
  const before = await page.evaluate(() => plan[0].dinner);
  await dinnerBtn(page).click();
  await page.fill("#cm-input", "something rich");
  await page.locator("#card-0 button", { hasText: /^Find a dinner$/ }).click();
  await page.waitForSelector("#card-0 >> text=breaks your diet or exclusions");
  assert.strictEqual(await page.locator("#card-0 button", { hasText: "Use this" }).count(), 0);
  assert.strictEqual(await page.evaluate(() => plan[0].dinner), before);
});

test("empty text asks for words and calls nothing; a failure changes nothing and says so", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls, setReply } = await setup();
  const before = await page.evaluate(() => plan[0].dinner);
  await dinnerBtn(page).click();
  await page.locator("#card-0 button", { hasText: /^Find a dinner$/ }).click();
  await page.waitForSelector("#card-0 >> text=Tell me what you want first");
  assert.strictEqual(calls.length, 0);
  setReply(() => ({ status: 502, body: {} }));
  await page.fill("#cm-input", "leftover dal");
  await page.locator("#card-0 button", { hasText: /^Find a dinner$/ }).click();
  await page.waitForSelector("#card-0 >> text=Couldn't find one just now");
  assert.strictEqual(await page.evaluate(() => plan[0].dinner), before);
  await page.locator("#card-0 button", { hasText: "Cancel" }).click();
  assert.strictEqual(await page.locator("#cm-input").count(), 0);
});

test("voice fills the box but never submits by itself", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls } = await setup();
  await page.evaluate(() => {
    window.webkitSpeechRecognition = class { start() { setTimeout(() => { this.onresult({ results: [[{ transcript: "I have leftover rice" }]] }); this.onend(); }, 20); } };
    window.SpeechRecognition = window.webkitSpeechRecognition;
  });
  await dinnerBtn(page).click();
  await page.locator("#cm-mic").click();
  await page.waitForFunction(() => document.getElementById("cm-input").value === "I have leftover rice");
  assert.strictEqual(await page.evaluate(() => changingCell.text), "I have leftover rice");
  assert.strictEqual(calls.length, 0, "not submitted until she taps Find");
});
