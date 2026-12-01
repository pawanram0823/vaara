// Recording a swap two families already agreed, the banner everyone sees, and the how-to, in a real browser.
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const root = path.join(__dirname, "..");
const stores = {};
function fakeGetStore({ name }) {
  if (!stores[name]) stores[name] = {};
  const d = stores[name];
  return {
    async get(k) { return d[k] !== undefined ? JSON.parse(JSON.stringify(d[k])) : null; },
    async setJSON(k, v) { d[k] = JSON.parse(JSON.stringify(v)); },
    async delete(k) { delete d[k]; },
  };
}
const origReq = Module.prototype.require;
Module.prototype.require = function (id) { return id === "@netlify/blobs" ? { getStore: fakeGetStore } : origReq.apply(this, arguments); };
const rotaFn = require("../netlify/functions/meal-rota.js");
const mealFn = require("../netlify/functions/communal-meal.js");
Module.prototype.require = origReq;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
function lambda(fn) {
  return (req, res) => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", async () => {
      const u = new URL(req.url, "http://x");
      const out = await fn.handler({ httpMethod: req.method, headers: req.headers, queryStringParameters: Object.fromEntries(u.searchParams), body: Buffer.concat(chunks).toString() });
      res.writeHead(out.statusCode, out.headers || {});
      res.end(out.body);
    });
  };
}


let server, port, browser;
test.before(async () => {
  let chromium;
  try { ({ chromium } = require("playwright")); } catch (e) { return; }
  server = http.createServer((req, res) => {
    const p = req.url.split("?")[0];
    if (p === "/.netlify/functions/meal-rota") return lambda(rotaFn)(req, res);
    if (p === "/.netlify/functions/communal-meal") return lambda(mealFn)(req, res);
    const f = path.join(root, p === "/" || p === "/brahmakamala" ? "meal-rota.html" : p);
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, r));
  port = server.address().port;
  for (const exe of [undefined, "/opt/pw-browsers/chromium"]) {
    try { browser = await chromium.launch(exe ? { executablePath: exe } : {}); break; } catch (e) {}
  }
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function openAs(id, me) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.clock.setFixedTime(new Date("2026-11-28T10:00:00+05:30"));
  await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (e) {} }, ["vaara_rota_me_" + id, JSON.stringify([me])]);
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  await page.route(/fonts\.googleapis|umami|cdnjs/, r => r.abort());
  await page.goto(`http://localhost:${port}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#months");
  return page;
}

test("record an agreed swap in two taps; everyone sees the banner, it leaves when a swapped day has passed, and the how-to is there", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const created = await rotaFn.handler({ httpMethod: "POST", body: JSON.stringify({ action: "create", school: "Brahmakamala", days: [
    { date: "2026-12-04", child: "Lian", weekday: "Fri", meals: 29 },
    { date: "2026-12-10", child: "Aryaveer D", weekday: "Thu", meals: 29 },
    { date: "2026-12-16", child: "Anagha", weekday: "Wed", meals: 29 },
    { date: "2026-12-21", child: "Farah", weekday: "Mon", meals: 29 },
    { date: "2026-12-22", child: "Anika", weekday: "Tue", meals: 29 } ] }) });
  const id = JSON.parse(created.body).id;

  const farah = await openAs(id, "Farah");
  assert.strictEqual(await farah.locator("#swapNotice .swapnote").count(), 0, "no banner before any swap");
  // One how-to on the page, not several (Pawan, 30 Nov 2026)
  assert.strictEqual(await farah.locator("summary", { hasText: /How (to swap|swapping)/ }).count(), 1, "the how-to is on the page once");
  const how = farah.locator("#swapNotice details.howswap");
  assert.strictEqual(await how.isVisible(), false, "with no swap made, it is tucked behind the How to swap link at the top (1 Dec 2026)");
  await farah.locator("#howSwapLink").click();
  assert.match(await how.innerText(), /How to swap your meal day/);
  assert.match(await how.innerText(), /Swap this day[\s\S]*Already agreed elsewhere[\s\S]*Ask on Vaara[\s\S]*Tell the school/);
  await farah.screenshot({ path: "/tmp/swap-1-howto-open.png" });

  await farah.locator("#yourDay button", { hasText: "Swap this day" }).click();
  await farah.waitForSelector(".sheet .swaplist");
  await farah.locator(".sheet .swapopt", { hasText: "Anika" }).first().click();
  await farah.waitForSelector(".sheet h3:has-text('Swap with Anika')");
  assert.ok(await farah.locator("#swapAsk").isVisible() && await farah.locator("#swapRecord").isVisible(), "both options are always on the screen");
  await farah.screenshot({ path: "/tmp/swap-2-record-sheet.png" });
  await farah.locator("#swapRecord").click();
  await farah.waitForSelector("#swapTellSchool");
  assert.match(await farah.locator(".sheet").innerText(), /Swap recorded/);
  assert.match(await farah.locator("#swapTellSchool").getAttribute("href"), /^mailto:officebougainvillea@/);
  // phones with no email app: the whole note can be copied instead
  await farah.evaluate(() => { window.__copied = ""; Object.defineProperty(navigator, "clipboard", { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }, configurable: true }); });
  await farah.locator("#sheetHost .mailcopy").click();
  const copied = await farah.evaluate(() => window.__copied);
  assert.match(copied, /^To: officebougainvillea@themontessorischool\.org\.in\nCc: kavyac@themontessorischool\.org\.in\nSubject: Communal meal day swap: Brahmakamala\n\nDear Team,/);
  assert.match(copied, /Farah's family \(Brahmakamala\) has swapped communal meal days with Anika's family\. We will now bring the meal on Tue 22 Dec, and Anika's family will bring it on Mon 21 Dec/);
  assert.ok(!/[–—]/.test(copied), "no dashes");
  await farah.screenshot({ path: "/tmp/swap-3-recorded.png" });
  await farah.locator(".sheet .x").click();

  // everyone else sees it at the top, with the real names and dates
  const lian = await openAs(id, "Lian");
  const note = await lian.locator("#swapNotice .swapnote").innerText();
  assert.match(note, /Swap made/);
  assert.match(note, /Farah now Tue 22 Dec/);
  assert.match(note, /Anika now Mon 21 Dec/);
  assert.strictEqual(await lian.locator("#swapHow").isVisible(), false, "the how-to waits behind the How to swap link, so Your day stays on the first screen");
  assert.match(note, /Want to swap too\?/);
  assert.ok(!/[–—]/.test(note), "no dashes");
  await lian.screenshot({ path: "/tmp/swap-4-banner-top.png" });
  assert.deepStrictEqual(lian.__errors, []);
  assert.deepStrictEqual(farah.__errors, []);

  // after the first of the two days has passed the banner goes away by itself
  const later = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await later.clock.setFixedTime(new Date("2026-12-22T09:00:00+05:30"));
  await later.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (e) {} }, ["vaara_rota_me_" + id, JSON.stringify(["Lian"])]);
  const lp = await later.newPage();
  await lp.route(/fonts\.googleapis|umami|cdnjs/, r => r.abort());
  await lp.goto(`http://localhost:${port}/meal-rota.html?id=${id}`);
  await lp.waitForSelector("#months");
  assert.strictEqual(await lp.locator("#swapNotice .swapnote").count(), 0, "the banner is gone once a swapped day has passed");

});

test("the family that recorded a swap can undo it from the confirmation, and the banner goes", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const created = await rotaFn.handler({ httpMethod: "POST", body: JSON.stringify({ action: "create", school: "Brahmakamala", days: [
    { date: "2026-12-16", child: "Anagha", weekday: "Wed", meals: 29 },
    { date: "2026-12-21", child: "Farah", weekday: "Mon", meals: 29 } ] }) });
  const id = JSON.parse(created.body).id;
  const p = await openAs(id, "Anagha");
  await p.locator("#yourDay button", { hasText: "Swap this day" }).click();
  await p.waitForSelector(".sheet .swaplist");
  await p.locator(".sheet .swapopt", { hasText: "Farah" }).first().click();
  await p.locator("#swapRecord").click();
  await p.waitForSelector("#swapUndo");
  assert.strictEqual(await p.locator("#swapNotice .swapnote").count(), 1, "banner is up");
  await p.locator("#swapUndo").click();
  await p.waitForFunction(() => !document.querySelector("#swapNotice .swapnote"));
  assert.match(await p.locator("#yourDay").innerText(), /Wed 16 Dec/, "back to the original day");
  assert.deepStrictEqual(p.__errors, []);
});

test("after a swap is recorded, the Your day card itself has the school email buttons, even after a reload", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const created = await rotaFn.handler({ httpMethod: "POST", body: JSON.stringify({ action: "create", school: "Brahmakamala", days: [
    { date: "2026-12-16", child: "Anagha", weekday: "Wed", meals: 32 },
    { date: "2026-12-22", child: "Anika", weekday: "Tue", meals: 32 } ] }) });
  const id = JSON.parse(created.body).id;
  await rotaFn.handler({ httpMethod: "POST", body: JSON.stringify({ action: "recordSwap", id, fromDate: "2026-12-16", toDate: "2026-12-22", byChild: "Anagha", agreed: true, key: "a".repeat(32) }) }); // recorded from Anagha's family phone
  const p = await openAs(id, "Anagha");
  const card = p.locator("#yourDay");
  assert.match(await card.innerText(), /Tue 22 Dec[\s\S]*Swapped, was Anika's family/);
  assert.match(await card.locator("#yourDayTellSchool").getAttribute("href"), /^mailto:officebougainvillea@/);
  assert.match(decodeURIComponent(await card.locator("#yourDayTellSchool").getAttribute("href")), /Anagha's family \(Brahmakamala\) has swapped communal meal days with Anika's family\. We will now bring the meal on Tue 22 Dec, and Anika's family will bring it on Wed 16 Dec/);
  assert.strictEqual(await card.locator(".mailcopy").count(), 1);
  await p.screenshot({ path: "/tmp/yourday-school.png" });
  assert.deepStrictEqual(p.__errors, []);
});
