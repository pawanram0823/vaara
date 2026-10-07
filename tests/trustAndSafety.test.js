// V09 / V10 / V11 / V12 (7 Oct 2026 audit): truthful copy, escaped user text.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { start } = require("./_harness");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const privacy = fs.readFileSync(path.join(__dirname, "..", "privacy.html"), "utf8");

test("pause copy makes no billing promise the app cannot keep (V09)", () => {
  assert.ok(!/you won't be charged while paused/i.test(html));
  assert.ok(!/won't be charged again until you resume/i.test(html));
  assert.ok(!/don't charge me next cycle/i.test(html));
  assert.match(html, /does not change any payment/);
});

test("no hardcoded owner key in the public page (V10)", () => {
  assert.ok(!/OWNER_KEY\s*=/.test(html));
  assert.ok(!/letmein/i.test(html));
});

test("no unsupported health claims in seasonal tips (V12)", () => {
  assert.ok(!/real home remedy|immunity habit|genuinely immunity|highest natural Vitamin C/i.test(html));
});

test("privacy copy states that guests still send usage events (V12)", () => {
  assert.match(privacy, /sends usage events to our servers even as a guest/);
  assert.ok(!/stored only on your device/.test(privacy));
});

let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

test("saved recipes render user text as text and refuse non-http links (V11)", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await h.open();
  const r = await page.evaluate(() => {
    window.__pwned = false;
    setSavedRecipes([
      { id: 1, name: '<img src=x onerror="window.__pwned=true">Dosa', url: "javascript:window.__pwned=true", note: "<b onmouseover=1>note</b>", savedAt: new Date().toISOString() },
      { id: 2, name: "Idli'\"); window.__pwned=true; (\"", url: "https://example.com/r", note: "", savedAt: new Date().toISOString() },
    ]);
    document.body.insertAdjacentHTML("beforeend", '<div id="saved-recipes-list"></div>');
    renderSavedRecipes();
    const el = document.getElementById("saved-recipes-list");
    return {
      imgs: el.querySelectorAll("img").length,
      bold: el.querySelectorAll("b").length,
      hrefs: [...el.querySelectorAll("a")].map(a => a.getAttribute("href")),
      text: el.textContent.includes("<img src=x"),
    };
  });
  assert.strictEqual(r.imgs, 0, "HTML in a dish name was rendered");
  assert.strictEqual(r.bold, 0, "HTML in a note was rendered");
  assert.deepStrictEqual(r.hrefs, ["https://example.com/r"]);
  assert.strictEqual(r.text, true);
  assert.strictEqual(await page.evaluate(() => window.__pwned), false);
});
