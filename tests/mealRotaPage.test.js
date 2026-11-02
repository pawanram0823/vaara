// The shared rota page, driven in a real browser. Two separate parents (two
// browser contexts, so separate localStorage) go through the whole flow: one
// seeds the schedule from a sheet and asks the group to take a day; the other
// opens the same link and takes it; the first reloads and sees it moved.
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const root = path.join(__dirname, "..");

// in-memory Blobs, shared with the function module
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

const ROWS = [
  ["November 2026", "", "Children House Communal Meal", "", ""],
  ["Date", "Name of the Child", "Contribution", "Days", "No of Meals to be sent"],
  [3, "Anagha", "Carrots", "Tuesday", 29],
  [4, "Farah", "Cucumber", "Wednesday", 29],
  [5, "Ishaan", "Beans", "Thursday", 29],
];

let server, port, browser;
test.before(async () => {
  let chromium;
  try { ({ chromium } = require("playwright")); } catch (e) { return; }
  server = http.createServer((req, res) => {
    const p = req.url.split("?")[0];
    if (p === "/.netlify/functions/meal-rota") return lambda(rotaFn)(req, res);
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
  page.on("dialog", d => d.accept());
  // Stub the SheetJS CDN: whatever file is uploaded, return our rows.
  await page.route(/cdnjs.*xlsx/, r => r.fulfill({ contentType: "text/javascript", body:
    'window.XLSX={read:function(){return{SheetNames:["November 2026"],Sheets:{"November 2026":{}}}},utils:{sheet_to_json:function(){return ' + JSON.stringify(ROWS) + '}}};' }));
  await page.route(/fonts\.googleapis|umami/, r => r.abort());
  return page;
}

test("two parents: seed the schedule, ask the group to take a day, another parent takes it", async (t) => {
  if (!browser) return t.skip("no Chromium available");

  // Parent 1 (Anagha's family) sets up the schedule from the sheet
  const p1 = await openPage();
  await p1.goto(BASE() + "/meal-rota.html");
  await p1.waitForSelector("#setup");
  await p1.fill("#mychild", "Anagha");
  await p1.setInputFiles("#file", { name: "rota.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3]) });
  await p1.click("#create");
  await p1.waitForSelector("#sched", { timeout: 15000 });
  const url = p1.url();
  assert.match(url, /\?id=[a-z0-9]{4,}/, "redirected to the shared link");

  // the full class is on the schedule
  let body = await p1.locator("#rows").innerText();
  assert.ok(/Anagha/.test(body) && /Farah/.test(body) && /Ishaan/.test(body), "the whole class shows");

  // Parent 1 says which child is theirs, then their own day offers a swap
  await p1.selectOption("#mePick", "Anagha");
  await p1.click("#meSave");
  await p1.waitForSelector("#meBadge");
  // Anagha's row (3 Nov) is the only one with an "Ask to swap" button
  const askButtons = p1.locator('#rows button', { hasText: "Ask to swap" });
  assert.strictEqual(await askButtons.count(), 1, "only my own day can be offered");
  await askButtons.first().click();
  await p1.waitForSelector("#swapBox");
  const swapMsg = await p1.inputValue("#swapText");
  assert.match(swapMsg, /can anyone take .*3 Nov/, "the broadcast names my date");
  assert.match(swapMsg, /\?id=/, "and carries the link");
  assert.ok(!/[–—]/.test(swapMsg), "no en or em dashes");
  assert.ok(/needs someone/.test(await p1.locator("#rows").innerText()), "my day is flagged open");

  // Parent 2 (Ishaan's family) opens the same link fresh, sees the open day, takes it
  const p2 = await openPage();
  await p2.goto(url);
  await p2.waitForSelector("#sched");
  assert.ok(/needs someone/.test(await p2.locator("#rows").innerText()), "the open request is visible to everyone");
  await p2.selectOption("#mePick", "Ishaan");
  await p2.click("#meSave");
  await p2.waitForSelector("#meBadge");
  const take = p2.locator('#rows button', { hasText: "I'll take it" });
  assert.strictEqual(await take.count(), 1, "exactly one open day to take");
  await take.first().click();
  await p2.waitForFunction(() => /swapped/.test(document.getElementById("rows").innerText));
  assert.ok(/Ishaan/.test(await p2.locator("#rows").innerText()));

  // Parent 1 reloads and sees the day has moved to Ishaan
  await p1.reload();
  await p1.waitForSelector("#sched");
  const after = await p1.locator("#rows").innerText();
  assert.ok(/swapped/.test(after), "the swap shows for the first parent too");
  assert.ok(/was Anagha/.test(after), "and remembers who had it");

  assert.deepStrictEqual(p1.__errors, []);
  assert.deepStrictEqual(p2.__errors, []);
  await p1.context().close();
  await p2.context().close();
});
