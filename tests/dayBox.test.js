// The day box on every day's card: "Want to eat something else today?". Say what you have or what you
// feel like, pick the meal (or say it in the sentence), get ONE dish, accept or try another.
// The dish generator is stubbed, so this proves Vaara's own handling (nothing changes until Use this,
// the right meal is changed, exclusions hold, failures change nothing, the leftover wording reaches the
// generator). It does NOT prove the real generator suggests good dishes.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");
let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

async function setup(overrides = {}) {
  const page = await h.open(overrides, { time: "2026-11-09T09:00:00+05:30" }); // a Monday
  const calls = [];
  let reply = () => ({ status: 200, body: { dish: "Lemon Rice", why: "Uses your leftover rice." } });
  await page.route("**/.netlify/functions/surprise", async (route) => {
    calls.push(JSON.parse(route.request().postData()));
    const r = reply(calls.length);
    await route.fulfill({ status: r.status, contentType: "application/json", body: JSON.stringify(r.body) });
  });
  await page.evaluate(() => { startDate = mondayOfWeek(new Date()); plan = []; generatePlan(); renderPlan(); switchTab("plan"); });
  return { page, calls, setReply: (f) => { reply = f; } };
}
const bar = (page, i = 0) => page.locator("#card-" + i + " button", { hasText: "Want to eat something else" });
const find = (page, i = 0, meal = "dinner") => page.locator("#card-" + i + " button", { hasText: new RegExp("^Find a " + meal + "$") });

test("every unlocked day has the box, today says today, a locked day has none", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup();
  assert.match(await bar(page, 0).innerText(), /something else today\?/);
  assert.match(await bar(page, 1).innerText(), /something else on Tuesday\?/);
  assert.match(await bar(page, 0).innerText(), /what you have at home or what you feel like/i);
  await page.evaluate(() => { plan[2].locked = true; renderPlan(); });
  assert.strictEqual(await bar(page, 2).count(), 0);
  assert.deepStrictEqual(page.__errors, []);
});

test("leftovers: dinner by default, shows Instead of, nothing changes until Use this", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls } = await setup();
  const before = await page.evaluate(() => ({ b: plan[0].bfastName, l: plan[0].lunch, d: plan[0].dinner }));
  await bar(page, 0).click();
  assert.ok(await page.locator("#dbx-input").isVisible());
  assert.ok(await page.locator("#dbx-mic").isVisible());
  await page.fill("#dbx-input", "I have leftover rice");
  await find(page, 0).click();
  await page.waitForSelector("#card-0 >> text=Lemon Rice");
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].mode, "craving");
  assert.strictEqual(calls[0].prompt, "For dinner: I have leftover rice");
  assert.ok(calls[0].avoid.includes(before.d), "the dish already there is never offered again");
  assert.match(await page.locator("#card-0").innerText(), new RegExp("Instead of " + before.d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.deepStrictEqual(await page.evaluate(() => ({ b: plan[0].bfastName, l: plan[0].lunch, d: plan[0].dinner })), before, "plan unchanged until Use this");

  await page.locator("#card-0 button", { hasText: "Use this for dinner" }).click();
  const after = await page.evaluate(() => ({ b: plan[0].bfastName, l: plan[0].lunch, d: plan[0].dinner, prot: plan[0].dinnerProtein, open: !!dayBox, total: plan[0].totalProtein }));
  assert.strictEqual(after.d, "Lemon Rice");
  assert.strictEqual(after.b, before.b);
  assert.strictEqual(after.l, before.l);
  assert.strictEqual(after.prot, "custom");
  assert.strictEqual(after.open, false);
  assert.ok(typeof after.total === "number", "day numbers were recalculated, never blocked");
  assert.ok(await bar(page, 0).count() === 1, "the box is back to its closed bar");
  assert.deepStrictEqual(page.__errors, []);
});

test("Try another avoids earlier picks", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls, setReply } = await setup();
  await bar(page, 0).click();
  await page.fill("#dbx-input", "feel like continental");
  await find(page, 0).click();
  await page.waitForSelector("#card-0 >> text=Lemon Rice");
  setReply(() => ({ status: 200, body: { dish: "Pasta Primavera", why: "Continental." } }));
  await page.locator("#card-0 button", { hasText: "Try another" }).click();
  await page.waitForSelector("#card-0 >> text=Pasta Primavera");
  assert.ok(calls[1].avoid.includes("Lemon Rice"));
});

test("the meal chips pick the meal, and saying the meal in the sentence beats the chip", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls } = await setup();
  await bar(page, 0).click();
  await page.locator("#card-0 button", { hasText: /^Lunch$/ }).click();
  assert.strictEqual(await page.evaluate(() => dayBox.meal), "lunch");
  await page.fill("#dbx-input", "something light");
  await find(page, 0, "lunch").click();
  await page.waitForSelector("#card-0 >> text=Lemon Rice");
  assert.strictEqual(calls[0].prompt, "For lunch: something light");
  await page.locator("#card-0 button", { hasText: "Use this for lunch" }).click();
  assert.strictEqual(await page.evaluate(() => plan[0].lunch), "Lemon Rice");

  await bar(page, 0).click();
  await page.fill("#dbx-input", "breakfast, I have leftover idli");
  await page.locator("#card-0 button", { hasText: /^Find a (dinner|breakfast)$/ }).click();
  await page.waitForSelector("#card-0 >> text=Use this for breakfast");
  assert.strictEqual(calls[1].prompt, "For breakfast: breakfast, I have leftover idli");
  await page.locator("#card-0 button", { hasText: "Use this for breakfast" }).click();
  const r = await page.evaluate(() => ({ b: plan[0].bfastName, prot: plan[0].bfastProtein }));
  assert.strictEqual(r.b, "Lemon Rice");
  assert.strictEqual(r.prot, "custom");
});

test("it works on any other day, and only one box is open at a time", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup();
  const mon = await page.evaluate(() => plan[0].dinner);
  await bar(page, 0).click();
  await bar(page, 3).click();
  assert.strictEqual(await page.locator("#dbx-input").count(), 1);
  assert.strictEqual(await page.evaluate(() => dayBox.d), 3);
  assert.match(await bar(page, 0).innerText(), /today\?/, "Monday went back to its bar");
  await page.fill("#dbx-input", "feel like continental");
  await find(page, 3).click();
  await page.waitForSelector("#card-3 >> text=Use this for dinner");
  await page.locator("#card-3 button", { hasText: "Use this for dinner" }).click();
  assert.strictEqual(await page.evaluate(() => plan[3].dinner), "Lemon Rice");
  assert.strictEqual(await page.evaluate(() => plan[0].dinner), mon, "other days untouched");
});

test("example lines fill the box without searching", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls } = await setup();
  await bar(page, 0).click();
  await page.locator("#card-0 button", { hasText: "Feel like continental" }).click();
  assert.strictEqual(await page.inputValue("#dbx-input"), "Feel like continental");
  assert.strictEqual(calls.length, 0);
});

test("a dish that breaks her exclusions is not offered", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, setReply } = await setup({ avoid: ["paneer"] });
  setReply(() => ({ status: 200, body: { dish: "Paneer Butter Masala", why: "x" } }));
  const before = await page.evaluate(() => plan[0].dinner);
  await bar(page, 0).click();
  await page.fill("#dbx-input", "something rich");
  await find(page, 0).click();
  await page.waitForSelector("#card-0 >> text=breaks your diet or exclusions");
  assert.strictEqual(await page.locator("#card-0 button", { hasText: "Use this" }).count(), 0);
  assert.strictEqual(await page.evaluate(() => plan[0].dinner), before);
});

test("empty text asks for words and calls nothing; a failure changes nothing and says so", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls, setReply } = await setup();
  const before = await page.evaluate(() => plan[0].dinner);
  await bar(page, 0).click();
  await find(page, 0).click();
  await page.waitForSelector("#card-0 >> text=first");
  assert.strictEqual(calls.length, 0);
  setReply(() => ({ status: 502, body: { error: "x" } }));
  await page.fill("#dbx-input", "rice based");
  await find(page, 0).click();
  await page.waitForSelector("#card-0 >> text=Couldn't find one just now");
  assert.strictEqual(await page.evaluate(() => plan[0].dinner), before);
  assert.strictEqual(await page.locator("#card-0 button", { hasText: "Use this" }).count(), 0);
});

test("Cancel closes the box and changes nothing", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup();
  const before = await page.evaluate(() => JSON.stringify(plan[0]));
  await bar(page, 0).click();
  await page.fill("#dbx-input", "x");
  await page.locator("#card-0 button", { hasText: /^Cancel$/ }).click();
  assert.strictEqual(await page.evaluate(() => dayBox), null);
  assert.strictEqual(await page.evaluate(() => JSON.stringify(plan[0])), before);
});

test("server: the leftover wording reaches the dish generator", async () => {
  process.env.ANTHROPIC_API_KEY = "test";
  const seen = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => { seen.push(JSON.parse(opts.body).messages[0].content); return { ok: true, json: async () => ({ content: [{ type: "text", text: '{"dish":"Lemon Rice","why":"x","time":"15"}' }] }) }; };
  try {
    delete require.cache[require.resolve("../netlify/functions/surprise.js")];
    const { handler } = require("../netlify/functions/surprise.js");
    const res = await handler({ headers: { origin: "https://getvaara.com" }, body: JSON.stringify({ prompt: "For dinner: I have leftover rice", mode: "craving" }) });
    assert.strictEqual(res.statusCode, 200);
    assert.match(seen[0], /already HAVE something at home/);
    assert.match(seen[0], /USES that up/);
    assert.match(seen[0], /For dinner: I have leftover rice/);
  } finally { global.fetch = realFetch; }
});
