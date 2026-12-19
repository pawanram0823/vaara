// The shared rota page as a November calendar, driven in a real browser. Two separate
// parents (two browser contexts) go through the whole flow: one seeds the schedule and
// proposes a swap by moving their day onto another's; the other opens the same link and
// accepts; both then see the two names traded.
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
// Pawan's owner key: the organiser box, the counts and the stats page only work with it (see isOwner in meal-rota.js).
const OWNER_KEY = "page-test-owner-key-0123456789";
process.env.ROTA_OWNER_KEY = OWNER_KEY;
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

// A real-looking November tab: tab name carries the year, A1 carries the month word.
const ROWS = [
  ["Nov", "", "Children House Communal Meal", "", ""],
  ["Date", "Name of the Child", "Contribution", "Days", "No of Meals to be sent"],
  [2, "Aryaveer", "x", "Monday", 29],
  [3, "Farah", "x", "Tuesday", 29],
  [4, "Simar", "x", "Wednesday", 29],
  [5, "Ayansh", "x", "Thursday", 29],
  [6, "Anagha", "Beans, potato, paneer", "Friday", 29],
  [11, "Liya", "x", "Wednesday", 29],
  [12, "Anika", "x", "Thursday", 29],
];

let server, port, browser;
test.before(async () => {
  let chromium;
  try { ({ chromium } = require("playwright")); } catch (e) { return; }
  server = http.createServer((req, res) => {
    const p = req.url.split("?")[0];
    if (p === "/.netlify/functions/meal-rota") return lambda(rotaFn)(req, res);
    if (p === "/.netlify/functions/communal-meal") return lambda(mealFn)(req, res);
    const f = path.join(root, p === "/" || p === "/parentplanner" || p === "/brahmakamala" || p === "/paarijatha" || p.startsWith("/rota/") ? "meal-rota.html" : p);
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

test("voice: ask by typing, get the answer, open the day, other families are refused", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const p = await openPage();
  await p.goto(BASE() + "/meal-rota.html?setup=1");
  await p.waitForSelector("#setup");
  await p.fill("#mychild", "Anagha");
  await p.setInputFiles("#file", { name: "rota.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3]) });
  await p.click("#create");
  await p.waitForSelector("#months", { timeout: 15000 });
  await p.click("#meChips button:has-text('Anagha')");
  await p.waitForSelector("#meBadge");

  assert.strictEqual(await p.locator("#voiceAsk .vbtn").count(), 1, "one Ask about dates button");
  await p.click("#voiceAsk .vbtn");
  await p.waitForSelector(".vsheet");
  assert.match(await p.locator(".vsheet").innerText(), /keep nothing you say/, "the privacy note is shown");
  await p.fill(".vsheet .vtype input", "When is my meal day?");
  await p.click(".vsheet .vtype button");
  await p.waitForSelector(".vsheet .va");
  assert.match(await p.locator(".vsheet .va").innerText(), /Fri 6 Nov/);
  await p.locator(".vsheet button", { hasText: "Open my day" }).click();
  await p.waitForSelector(".sheet h3:has-text('Fri 6 Nov')");

  await p.click("#voiceAsk .vbtn");
  await p.fill(".vsheet .vtype input", "Who swapped with Anika?");
  await p.click(".vsheet .vtype button");
  assert.match(await p.locator(".vsheet .va").innerText(), /only answer about your own family/);
  await p.locator(".vsheet button", { hasText: "Ask another" }).click();
  await p.fill(".vsheet .vtype input", "What is the school fee?");
  await p.click(".vsheet .vtype button");
  await p.waitForSelector(".vsheet .va:has-text(\"I don't have that\")", { timeout: 10000 }); // the rules cannot place it, so the page asks the sorter first, then gives the honest answer
  assert.deepStrictEqual(p.__errors, [], "no page errors");
});

test("voice call-out: first screen under the top notice, quick questions, a mic button once it scrolls away", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const p = await openPage();
  await p.goto(BASE() + "/meal-rota.html?setup=1");
  await p.waitForSelector("#setup");
  await p.fill("#mychild", "Anagha");
  await p.setInputFiles("#file", { name: "rota.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3]) });
  await p.click("#create");
  await p.waitForSelector("#months", { timeout: 15000 });

  // Placed right after the school update box (which stays first) and before the child picker.
  const order = await p.evaluate(() => {
    const v = document.getElementById("voiceAsk"), top = document.getElementById("topNotice"), me = document.getElementById("meCard");
    return { afterTop: top.nextElementSibling === v, beforeMe: !!(v.compareDocumentPosition(me) & Node.DOCUMENT_POSITION_FOLLOWING), top: v.getBoundingClientRect().top };
  });
  assert.ok(order.afterTop, "the call-out sits right under the top notice");
  assert.ok(order.beforeMe, "the call-out comes before the child picker");
  assert.ok(order.top < 844 - 150, "the whole call-out is on the first phone screen (top at " + order.top + ")");
  assert.match(await p.locator("#voiceAsk").innerText(), /Ask by voice/);
  assert.strictEqual(await p.locator("#voiceAsk").getAttribute("data-area"), "Ask by voice", "taps are counted under their own name");

  // A quick question asks straight away, no typing or speaking.
  await p.locator("#voiceAsk .vchip", { hasText: "My meal day" }).click();
  await p.waitForSelector(".vsheet .va");
  assert.match(await p.locator(".vsheet .vq").innerText(), /When is my meal day\?/);
  await p.locator(".vsheet .x").click();

  // The round mic button stays hidden while the card is on screen, shows once it scrolls away, and hides behind an open panel.
  assert.strictEqual(await p.locator("#voiceFab").isVisible(), false, "no floating mic while the card is in view");
  await p.click("#meChips button:has-text('Anagha')");
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.waitForSelector("#voiceFab.show", { timeout: 3000 });
  assert.ok(await p.locator("#voiceFab").isVisible(), "floating mic shows after scrolling");
  await p.click("#voiceFab");
  await p.waitForSelector(".vsheet");
  assert.strictEqual(await p.locator("#voiceFab").isVisible(), false, "floating mic hides while the panel is open");
  await p.locator(".vsheet .x").click();
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForFunction(() => !document.getElementById("voiceFab").classList.contains("show"));
  assert.deepStrictEqual(p.__errors, [], "no page errors");
});
