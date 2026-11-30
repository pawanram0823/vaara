// Parents with more than one child in the class: pick several children, see each child's day, swap and accept
// for the right child, never offer a swap with your own other child, and old phones that saved one name still work.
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

const ROWS = [];
let server, port, browser;
test.before(async () => {
  let chromium;
  try { ({ chromium } = require("playwright")); } catch (e) { return; }
  server = http.createServer((req, res) => {
    const p = req.url.split("?")[0];
    if (p === "/.netlify/functions/meal-rota") return lambda(rotaFn)(req, res);
    if (p === "/.netlify/functions/communal-meal") return lambda(mealFn)(req, res);
    const f = path.join(root, p === "/" ? "meal-rota.html" : p);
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

const BASE = () => `http://localhost:${port}`;
async function openPage() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.clock.setFixedTime(new Date("2026-11-01T10:00:00+05:30"));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  await page.route(/cdnjs.*xlsx/, r => r.fulfill({ contentType: "text/javascript", body:
    'window.XLSX={read:function(){return{SheetNames:["Nov 2026"],Sheets:{"Nov 2026":{}}}},utils:{sheet_to_json:function(){return ' + JSON.stringify(ROWS) + '}}};' }));
  await page.route(/fonts\.googleapis|umami/, r => r.abort());
  return page;
}
// phones get a list of rows (one per school day); the month grid is for wide screens

const row = (page, name) => page.locator(".row.has", { hasText: name });
const DAYS = [
  { date: "2026-11-06", child: "Anagha", meals: 29 },
  { date: "2026-11-09", child: "Farah", meals: 29 },
  { date: "2026-11-12", child: "Anika", meals: 29 },
  { date: "2026-11-13", child: "Liya", meals: 29 },
];
async function seed() {
  const r = await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "create", days: DAYS }),
  })).json();
  return r.id;
}
const getRota = async (id) => (await fetch(`${BASE()}/.netlify/functions/meal-rota?id=${id}`)).json();
async function pickBoth(page, id) {
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#meChips");
  await page.click("#meChips button:has-text('Anagha')");
  await page.waitForSelector("#meBadge");
  await page.click("#meAdd");
  await page.waitForSelector("#meChips button");
  await page.click("#meChips button:has-text('Anika')");
  await page.waitForFunction(() => /Anika/.test(document.querySelector("#meName").innerText));
}

test("pick one child with one tap, then add another: both are saved, both days are mine", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await seed();
  const page = await openPage();
  await pickBoth(page, id);
  assert.match(await page.locator("#meBadge").innerText(), /Your children:\s*Anagha\s*×\s*Anika\s*×/);
  assert.deepStrictEqual(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), "vaara_rota_me_" + id)), ["Anagha", "Anika"]);
  // one card per child, each with its own day and swap button
  const cards = await page.locator("#yourDay .card.yours").allInnerTexts();
  assert.strictEqual(cards.length, 2);
  assert.match(cards[0], /Anagha's day[\s\S]*Fri 6 Nov[\s\S]*Swap Anagha's day/i);
  assert.match(cards[1], /Anika's day[\s\S]*Thu 12 Nov[\s\S]*Swap Anika's day/i);
  // both days are marked You, the others are not
  assert.strictEqual(await page.locator(".row.mine").count(), 2);
  assert.strictEqual(await row(page, "Farah").evaluate((e) => e.classList.contains("mine")), false);
  // the picker no longer offers the children already picked
  await page.click("#meAdd");
  const offered = await page.locator("#meChips button").allInnerTexts();
  assert.ok(!offered.includes("Anagha") && !offered.includes("Anika") && offered.includes("Farah"));
  await page.click("#meAddCancel");
  await page.waitForSelector("#meBadge");
  // the feedback line names both
  const fb = decodeURIComponent((await page.locator("#fbBtn").getAttribute("href")).split("?text=")[1]);
  assert.match(fb, /I am the parent of Anagha and Anika/);
  assert.ok(!/[–—]/.test(fb));
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("swap for the second child: it is Anika's day that goes, and your other child's day is not a target", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await seed();
  const page = await openPage();
  await pickBoth(page, id);
  await page.locator("#yourDay button", { hasText: "Swap Anika's day" }).click();
  await page.waitForSelector(".sheet .swaplist");
  assert.match(await page.locator(".sheet h3").innerText(), /Swap your Thu 12 Nov with/, "it is Anika's day being swapped");
  // my own other child's day is not offered; another family's is
  assert.strictEqual(await page.locator(".sheet .swapopt", { hasText: "Anagha" }).count(), 0);
  assert.strictEqual(await page.locator(".sheet .swapopt", { hasText: "Farah" }).count(), 1);
  await page.locator(".sheet .swapopt", { hasText: "Farah" }).click();
  await page.waitForSelector(".sheet h3:has-text('Swap with')");
  await page.locator(".sheet button", { hasText: "Ask " }).click();
  await page.waitForSelector("#swapText");
  const msg = await page.inputValue("#swapText");
  assert.match(msg, /take our .*12 Nov/, "the message is about Anika's day");
  const r = await getRota(id);
  assert.strictEqual(r.proposals.length, 1);
  assert.strictEqual(r.proposals[0].aChild, "Anika");
  assert.strictEqual(r.proposals[0].bChild, "Farah");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a request for the second child's day can be accepted, and it names the right child", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await seed();
  // Liya's parent asks for Anika's day
  await fetch(`${BASE()}/.netlify/functions/meal-rota`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "proposeSwap", id, fromDate: "2026-11-13", toDate: "2026-11-12", byChild: "Liya", key: "1".repeat(32) }) }); // Liya's own phone, with its family key
  const page = await openPage();
  await pickBoth(page, id);
  const ask = await page.locator("#yourDay .card.ask").innerText();
  assert.match(ask, /Liya's family would like Anika's Thu 12 Nov/);
  await page.locator("#yourDay .card.ask button", { hasText: "Accept the swap" }).click();
  await page.waitForFunction(() => !document.querySelector("#yourDay .card.ask"));
  const r = await getRota(id);
  assert.strictEqual(r.proposals.length, 0);
  const day = (d) => r.days.find((x) => x.date === d).child;
  assert.strictEqual(day("2026-11-12"), "Liya");
  assert.strictEqual(day("2026-11-13"), "Anika");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("removing one child, and 'change', both work", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await seed();
  const page = await openPage();
  await pickBoth(page, id);
  await page.locator("#meName button[aria-label='Remove Anagha']").click();
  await page.waitForFunction(() => /^You are/.test(document.querySelector("#meLabel").innerText));
  assert.strictEqual(await page.locator("#yourDay .card.yours").count(), 1);
  assert.deepStrictEqual(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), "vaara_rota_me_" + id)), ["Anika"]);
  await page.click("#meChange");
  await page.waitForSelector("#meCard:visible");
  assert.strictEqual(await page.evaluate((k) => localStorage.getItem(k), "vaara_rota_me_" + id), null);
  await page.context().close();
});

test("a phone that saved a single name before this change keeps working, and can add a second child", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await seed();
  const page = await openPage();
  await page.addInitScript((k) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, "Anagha"); } catch (e) {} }, "vaara_rota_me_" + id);
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#meBadge");
  assert.match(await page.locator("#meBadge").innerText(), /You are\s*Anagha/);
  assert.match(await page.locator("#yourDay").innerText(), /Your day[\s\S]*Fri 6 Nov/i);
  assert.strictEqual(await page.locator(".row.mine").count(), 1);
  await page.click("#meAdd");
  await page.click("#meChips button:has-text('Anika')");
  await page.waitForFunction(() => /Anika/.test(document.querySelector("#meName").innerText));
  assert.strictEqual(await page.locator(".row.mine").count(), 2);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});
