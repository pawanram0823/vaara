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
const cell = (page, name) => page.locator(".cell.has", { hasText: name });

test("two parents: seed a November calendar, propose a swap by moving a day, the other accepts", async (t) => {
  if (!browser) return t.skip("no Chromium available");

  // Parent 1 (Anagha) sets up the schedule
  const p1 = await openPage();
  await p1.goto(BASE() + "/meal-rota.html");
  await p1.waitForSelector("#setup");
  await p1.fill("#mychild", "Anagha");
  await p1.setInputFiles("#file", { name: "rota.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3]) });
  await p1.click("#create");
  await p1.waitForSelector("#months", { timeout: 15000 });
  const url = p1.url();
  assert.match(url, /\?id=[a-z0-9]{4,}/);

  // it reads like a calendar: a November heading and the class in day cells
  assert.match(await p1.locator("#months").innerText(), /November 2026/);
  const body = await p1.locator("#months").innerText();
  assert.ok(/Anagha/.test(body) && /Anika/.test(body) && /Farah/.test(body), "the class is on the calendar");

  // Parent 1 says which child is theirs; their day is tagged You
  await p1.selectOption("#mePick", "Anagha");
  await p1.click("#meSave");
  await p1.waitForSelector("#meBadge");
  assert.match(await cell(p1, "Anagha").innerText(), /You/, "my own day is marked");

  // open my day, start a swap, pick Anika's day as the target
  await cell(p1, "Anagha").click();
  await p1.waitForSelector(".sheet");
  await p1.locator(".sheet button", { hasText: "Swap this day" }).click();
  await p1.waitForSelector("#swapHelp:visible");
  await cell(p1, "Anika").click();                       // the target day
  await p1.waitForSelector(".sheet", { timeout: 5000 });
  assert.match(await p1.locator(".sheet").innerText(), /Swap these two days/);
  await p1.locator(".sheet button", { hasText: "Propose and message" }).click();
  // the proposal message is offered to send to Anika
  await p1.waitForSelector("#swapText");
  const msg = await p1.inputValue("#swapText");
  assert.match(msg, /take your .*12 Nov/);
  assert.match(msg, /take our .*6 Nov/);
  assert.match(msg, /\?id=/);
  assert.ok(!/[–—]/.test(msg), "no en or em dashes");
  // names have NOT changed yet; both days show pending
  assert.match(await cell(p1, "Anagha").innerText(), /swap\?/, "my day is pending, not moved");

  // Parent 2 (Anika) opens the same link, accepts the swap
  const p2 = await openPage();
  await p2.goto(url);
  await p2.waitForSelector("#months");
  await p2.selectOption("#mePick", "Anika");
  await p2.click("#meSave");
  await p2.waitForSelector("#meBadge");
  await p2.locator(".cell.pending", { hasText: "Anika" }).first().click();
  await p2.waitForSelector(".sheet");
  await p2.locator(".sheet button", { hasText: "Accept the swap" }).click();
  // the two names have traded for everyone
  await p2.waitForFunction(() => /swapped/.test(document.getElementById("months").innerText));
  assert.match(await cell(p2, "Anika").innerText(), /\b6\b/, "Anika now holds 6 Nov");

  // Parent 1 reloads and sees the trade
  await p1.reload();
  await p1.waitForSelector("#months");
  const after = await p1.locator("#months").innerText();
  assert.ok(/swapped/.test(after), "the swap shows for the first parent too");

  assert.deepStrictEqual(p1.__errors, []);
  assert.deepStrictEqual(p2.__errors, []);
  await p1.context().close();
  await p2.context().close();
});
