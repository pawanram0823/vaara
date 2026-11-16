// Day box, round 2: voice and examples in Hindi, Kannada and Tamil, tappable "What's at home" chips,
// and telling the cook after a change to today or tomorrow. The dish generator and WhatsApp are stubbed,
// so this proves Vaara's own handling. It does NOT prove the real generator writes good Hindi, Kannada
// or Tamil, or that a real phone's speech engine understands them.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");
let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

async function setup(overrides = {}, { cookPhone = "" } = {}) {
  const page = await h.open(overrides, { time: "2026-11-09T09:00:00+05:30" }); // a Monday
  const calls = [];
  await page.route("**/.netlify/functions/surprise", async (route) => {
    calls.push(JSON.parse(route.request().postData()));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ dish: "Curd Rice", why: "Uses what you have." }) });
  });
  await page.evaluate((phone) => {
    try { localStorage.removeItem("vaara_voice_lang"); } catch (e) {}
    try { if (phone) localStorage.setItem("vaara_cook_phone", phone); else localStorage.removeItem("vaara_cook_phone"); } catch (e) {}
    window.__opened = [];
    window.open = (u) => { window.__opened.push(u); return null; };
    window.__recLang = [];
    const Fake = function () { this.start = () => { window.__recLang.push(this.lang); }; };
    window.SpeechRecognition = Fake; window.webkitSpeechRecognition = Fake;
    startDate = mondayOfWeek(new Date()); plan = []; generatePlan(); renderPlan(); switchTab("plan");
  }, cookPhone);
  return { page, calls };
}
const bar = (page, i = 0) => page.locator("#card-" + i + " button", { hasText: "Want to eat something else" });
const chip = (page, name, i = 0) => page.locator("#card-" + i + " button", { hasText: new RegExp("^(✓ )?" + name) });
const find = (page, i = 0, meal = "dinner") => page.locator("#card-" + i + " button", { hasText: new RegExp("^Find a " + meal + "$") });

test("language chips switch the mic language and the example lines", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup();
  await bar(page, 0).click();
  await page.locator("#dbx-mic").click();
  assert.deepStrictEqual(await page.evaluate(() => window.__recLang), ["en-IN"], "English by default");
  for (const [label, code, example] of [["हिन्दी", "hi-IN", "कल की रोटी बची है"], ["ಕನ್ನಡ", "kn-IN", null], ["தமிழ்", "ta-IN", null]]) {
    await page.locator("#card-0 button", { hasText: new RegExp("^" + label + "$") }).click();
    await page.locator("#dbx-mic").click();
    const langs = await page.evaluate(() => window.__recLang);
    assert.strictEqual(langs[langs.length - 1], code);
    const first = await page.evaluate(() => CM_EXAMPLES[cmLang()][0]);
    assert.ok(await page.locator("#card-0 button", { hasText: first }).count() >= 1, "examples follow the language: " + label);
  }
  // The choice is remembered for next time.
  assert.strictEqual(await page.evaluate(() => localStorage.getItem("vaara_voice_lang")), "ta");
  assert.deepStrictEqual(page.__errors, []);
});

test("tapping a Hindi example fills the box without searching", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls } = await setup();
  await bar(page, 0).click();
  await page.locator("#card-0 button", { hasText: /^हिन्दी$/ }).click();
  const first = await page.evaluate(() => CM_EXAMPLES.hi[0]);
  await page.locator("#card-0 button", { hasText: first }).click();
  assert.strictEqual(await page.inputValue("#dbx-input"), first);
  assert.strictEqual(calls.length, 0);
});

test("What's at home chips compose the request, and chips alone are enough", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls } = await setup();
  await bar(page, 0).click();
  await chip(page, "Rice").click();
  await chip(page, "Curd").click();
  await find(page, 0).click();
  await page.waitForSelector("#card-0 >> text=Curd Rice");
  assert.strictEqual(calls.length, 1, "no typing needed");
  assert.strictEqual(calls[0].prompt, "For dinner: What can I make with what I have? I have at home: Rice, Curd.");
  assert.strictEqual(calls[0].lang, "en");
  // Typing plus chips keeps both.
  await page.fill("#dbx-input", "something light");
  await find(page, 0).click();
  await page.waitForFunction(() => true);
  await page.waitForTimeout(200);
  assert.strictEqual(calls[1].prompt, "For dinner: something light I have at home: Rice, Curd.");
  assert.deepStrictEqual(page.__errors, []);
});

test("no chips and no words still asks for something, and sends nothing", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls } = await setup();
  await bar(page, 0).click();
  await find(page, 0).click();
  assert.match(await page.locator("#card-0").innerText(), /Tell me what you have/);
  assert.strictEqual(calls.length, 0);
});

test("local-script names show beside English, and the language goes to the generator", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page, calls } = await setup();
  await bar(page, 0).click();
  await page.locator("#card-0 button", { hasText: /^தமிழ்$/ }).click();
  assert.ok(await page.locator("#card-0 button", { hasText: "Curd · தயிர்" }).count() === 1);
  await chip(page, "Curd").click();
  await find(page, 0).click();
  await page.waitForSelector("#card-0 >> text=Curd Rice");
  assert.strictEqual(calls[0].lang, "ta");
  assert.match(calls[0].prompt, /I have at home: Curd\./, "the English name is what the generator gets");
});

test("a vegetarian never sees Eggs, and an excluded food is hidden", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup({ diet: "vegetarian", avoid: ["paneer"] });
  await bar(page, 0).click();
  assert.strictEqual(await chip(page, "Eggs").count(), 0);
  assert.strictEqual(await chip(page, "Paneer").count(), 0);
  assert.strictEqual(await chip(page, "Rice").count(), 1);
});

test("meal words in Hindi, Kannada and Tamil pick the meal", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup();
  const r = await page.evaluate(() => [
    dbxMealFromText("आज दोपहर में कुछ हल्का"), dbxMealFromText("ರಾತ್ರಿ ಚಪಾತಿ ಬೇಡ"), dbxMealFromText("காலை இட்லி வேண்டாம்"),
    dbxMealFromText("kuch hallka"),
  ]);
  assert.deepStrictEqual(r.slice(0, 3), ["lunch", "dinner", "bfastName"]);
  assert.ok(!r[3], "no meal word means no guess");
});

async function change(page, i = 0) {
  await bar(page, i).click();
  await page.fill("#dbx-input", "I have curd");
  await find(page, i).click();
  await page.waitForSelector("#card-" + i + " >> text=Curd Rice");
  await page.locator("#card-" + i + " button", { hasText: "Use this for dinner" }).click();
}

test("cook notice: today, with a cook, sends the cook's language message on WhatsApp", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup({}, { cookPhone: "+91 98765 43210" });
  const old = await page.evaluate(() => plan[0].dinner);
  await page.evaluate(() => { cookLang = "hindi"; });
  await change(page, 0);
  const txt = await page.locator("#card-0").innerText();
  assert.match(txt, /Dinner changed to Curd Rice/);
  assert.match(txt, /Your cook doesn't know yet/);
  assert.doesNotMatch(txt, /vegetables list you approved/, "no stale warning when nothing was approved");
  await page.locator("#card-0 button", { hasText: "Tell my cook on WhatsApp" }).click();
  const opened = await page.evaluate(() => window.__opened);
  assert.strictEqual(opened.length, 1);
  assert.ok(opened[0].startsWith("https://wa.me/919876543210?text="));
  const msg = decodeURIComponent(opened[0].split("text=")[1]);
  assert.match(msg, /रात का खाना|डिनर|रात/);
  assert.ok(msg.includes("Curd Rice") && msg.includes(old), "dish and the old dish are named");
  assert.match(msg, /सोमवार 9 Nov/);
  assert.strictEqual(await page.locator("#card-0 button", { hasText: "Tell my cook" }).count(), 0, "notice clears after sending");
  assert.deepStrictEqual(page.__errors, []);
});

test("cook notice: English message, tomorrow too, but not three days out or without a cook", async (t) => {
  if (!h) return t.skip("no chromium");
  const a = await setup({}, { cookPhone: "9876543210" });
  await a.page.evaluate(() => { cookLang = "english"; });
  await change(a.page, 1);
  await a.page.locator("#card-1 button", { hasText: "Tell my cook on WhatsApp" }).click();
  const msg = decodeURIComponent((await a.page.evaluate(() => window.__opened))[0].split("text=")[1]);
  assert.match(msg, /^Change for Tuesday 10 Nov dinner: please make Curd Rice instead of /);
  await change(a.page, 3);
  assert.strictEqual(await a.page.locator("#card-3 button", { hasText: "Tell my cook" }).count(), 0, "three days away is too early");

  const b = await setup({}, { cookPhone: "" });
  await change(b.page, 0);
  assert.strictEqual(await b.page.locator("#card-0 button", { hasText: "Tell my cook" }).count(), 0, "no cook set up, no notice");
  assert.deepStrictEqual(a.page.__errors.concat(b.page.__errors), []);
});

test("cook notice: 'Not now' dismisses it, and the stale vegetable list is called out", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup({}, { cookPhone: "9876543210" });
  await page.evaluate(() => {
    const ds = cmDateStr(0);
    profile.cook = profile.cook || {};
    profile.cook.veg = profile.cook.veg || {}; profile.cook.veg[ds] = ["Onion", "Tomato"];
  });
  await change(page, 0);
  assert.match(await page.locator("#card-0").innerText(), /vegetables list you approved for this day no longer matches/);
  await page.locator("#card-0 button", { hasText: "Not now" }).click();
  assert.strictEqual(await page.locator("#card-0 button", { hasText: "Tell my cook" }).count(), 0);
  assert.strictEqual((await page.evaluate(() => window.__opened)).length, 0, "nothing was sent");
});

test("a row-level 'Change this' also offers to tell the cook", async (t) => {
  if (!h) return t.skip("no chromium");
  const { page } = await setup({}, { cookPhone: "9876543210" });
  await page.evaluate(() => { cmApply(0, "dinner", "Lemon Rice"); });
  assert.match(await page.locator("#card-0").innerText(), /Dinner changed to Lemon Rice/);
});

test("server: a chosen language adds a line for the reason, none by default", async () => {
  process.env.ANTHROPIC_API_KEY = "test";
  const seen = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => { seen.push(JSON.parse(opts.body).messages[0].content); return { ok: true, json: async () => ({ content: [{ type: "text", text: '{"dish":"Curd Rice","why":"x","time":"15"}' }] }) }; };
  try {
    delete require.cache[require.resolve("../netlify/functions/surprise.js")];
    const { handler } = require("../netlify/functions/surprise.js");
    await handler({ headers: { origin: "https://getvaara.com" }, body: JSON.stringify({ prompt: "For dinner: curd", mode: "craving", lang: "kn" }) });
    await handler({ headers: { origin: "https://getvaara.com" }, body: JSON.stringify({ prompt: "For dinner: curd", mode: "craving", lang: "en" }) });
    await handler({ headers: { origin: "https://getvaara.com" }, body: JSON.stringify({ prompt: "For dinner: curd", mode: "craving", lang: "xx" }) });
    assert.match(seen[0], /Write the "why" sentence in Kannada/);
    assert.match(seen[0], /Keep the dish name itself in English/);
    assert.doesNotMatch(seen[1], /sentence in/);
    assert.doesNotMatch(seen[2], /sentence in/);
  } finally { global.fetch = realFetch; }
});
