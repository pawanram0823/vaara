// The Plan tab answers "what is for dinner" first: the week's plan sits directly under the week bar, the big
// Generate button comes after it and asks before replacing the week, and the quiet extras are folded into one row.
// The four first tabs fit whole on a phone. Driven in a real browser; network functions are stubbed.
const test = require("node:test");
const assert = require("node:assert");
const { start } = require("./_harness");
let h;
test.before(async () => { h = await start(); });
test.after(async () => { if (h) await h.close(); });

async function open() {
  const page = await h.open({}, { time: "2026-11-09T21:00:00+05:30" }); // Monday, 9pm
  await page.evaluate(() => { startDate = mondayOfWeek(new Date()); plan = []; generatePlan(); renderPlan(); switchTab("plan"); });
  return page;
}
const follows = (page, a, b) => page.evaluate(([x, y]) => !!(document.querySelector(x).compareDocumentPosition(document.querySelector(y)) & Node.DOCUMENT_POSITION_FOLLOWING), [a, b]);

test("the week's plan comes first, then Generate, the week note, the quick solver, and the extras last", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await open();
  const order = ["#cards", ".gen-btn[onclick*=confirmRegenAll]", "#week-note-input", "#surprise-prompt", "#recipe-lookup-name", "#more-extras"];
  for (let i = 0; i < order.length - 1; i++) assert.ok(await follows(page, order[i], order[i + 1]), order[i] + " should come before " + order[i + 1]);
  assert.ok(await follows(page, ".week-bar", "#cards"), "the plan sits right under the week bar");
  // today's card is on the first screen of a phone, not pushed below the fold
  const top = await page.evaluate(() => document.querySelector("#card-0").getBoundingClientRect().top);
  assert.ok(top < 420, "today's card starts at " + Math.round(top) + "px, high on the first screen");
  assert.deepStrictEqual(page.__errors, []);
});

test("cooks nearby, call for help and music are folded into one closed More row", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await open();
  const more = page.locator("#more-extras");
  assert.strictEqual(await more.evaluate(d => d.open), false);
  assert.strictEqual(await page.locator("#more-extras > summary").isVisible(), true);
  assert.strictEqual(await page.locator("#community-panel").isVisible(), false);
  for (const id of ["#community-toggle-icon", "#companions-toggle-icon", "#companions-list"]) assert.ok(await page.evaluate(i => !!document.querySelector("#more-extras " + i), id), id + " still lives in More");
  assert.ok(await page.evaluate(() => !!document.querySelector("#more-extras [onclick*=openMusicSuggestion]")));
  await page.locator("#more-extras > summary").click();
  assert.strictEqual(await more.evaluate(d => d.open), true);
  await page.locator("#more-extras [onclick*=toggleCommunityPanel]").click();
  assert.strictEqual(await page.locator("#community-panel").isVisible(), true, "a panel inside More still opens");
  assert.deepStrictEqual(page.__errors, []);
});

test("Generate New Plan asks first: Cancel keeps the week, OK replaces it", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await open();
  await page.evaluate(() => { window.__regen = 0; window.regenAll = function () { window.__regen++; }; });
  let asked = "";
  page.once("dialog", d => { asked = d.message(); d.dismiss(); });
  await page.locator(".gen-btn[onclick*=confirmRegenAll]").click();
  assert.match(asked, /Replace this week's plan with a new one\? You can't undo this\./);
  assert.strictEqual(await page.evaluate(() => window.__regen), 0, "Cancel changes nothing");
  page.once("dialog", d => d.accept());
  await page.locator(".gen-btn[onclick*=confirmRegenAll]").click();
  assert.strictEqual(await page.evaluate(() => window.__regen), 1, "OK replaces the week");
  assert.ok(!/[–—]/.test(asked), "no en or em dashes");
  assert.deepStrictEqual(page.__errors, []);
});

test("phone: the first four tabs fit whole beside the scroll arrow, Send to Cook is not cut off", async (t) => {
  if (!h) return t.skip("no chromium");
  const page = await open();
  const box = await page.evaluate(() => {
    const cook = document.querySelector("#cook-tab").getBoundingClientRect();
    const arrow = document.querySelector("#tabs-scroll-btn").getBoundingClientRect();
    return { cookRight: cook.right, arrowLeft: arrow.left, text: document.querySelector("#cook-tab").textContent };
  });
  assert.strictEqual(box.text, "Send to Cook");
  assert.ok(box.cookRight <= box.arrowLeft + 1, "Send to Cook ends at " + Math.round(box.cookRight) + " and the arrow starts at " + Math.round(box.arrowLeft));
});
