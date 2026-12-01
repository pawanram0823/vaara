// Ask the class for help: Vaara writes the swap ask; the parent posts it in the class WhatsApp group themselves.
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
async function openAt(when) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Kolkata" });
  await ctx.clock.setFixedTime(new Date(when));
  return ctx.newPage();
}
async function makeClass() {
  const r = await fetch(`${BASE()}/.netlify/functions/meal-rota`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", school: "Paarijatha",
      days: [
        { date: "2026-12-01", child: "Anika", weekday: "Tue", meals: 29 },
        { date: "2026-12-03", child: "Anagha", weekday: "Thu", meals: 29, groceries: "Rice, dal" },
      ],
      events: [
        { date: "2026-12-11", title: "Community Service Day", type: "event", half: true },
        { date: "2026-12-12", title: "Kriyothsava 2026", type: "event" },
        { date: "2026-12-19", title: "Family Photo", type: "event" },
        { date: "2026-12-24", title: "Christmas Holidays", type: "holiday" },
        { date: "2026-12-25", title: "Christmas Holidays", type: "holiday" },
        { date: "2027-01-09", title: "PTM", type: "meeting" },
      ] }) });
  return (await r.json()).id;
}
const rows = async (page) => (await page.locator("#nfyCard .nfy-row").allInnerTexts()).map(t => t.replace(/\s+/g, " "));

test("Ask the class for help: days are optional, the message carries the link, nothing is sent by Vaara", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const page = await openAt("2026-11-29T10:00:00+05:30");
  const errors = []; page.on("pageerror", e => errors.push(String(e)));
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.locator("#meChips .chip2", { hasText: "Anagha" }).click();
  await page.locator("#yourDay button", { hasText: "Ask the class for help" }).click();
  await page.waitForSelector(".asksheet");
  const msgOf = async () => decodeURIComponent((await page.locator("#askPost").getAttribute("href")).split("?text=")[1]);
  let msg = await msgOf();
  assert.match(msg, /^Hi, would anyone from Paarijatha be willing to swap their lunch duty with me\? Mine is Thu 3 Dec\. Once we agree, we can record it and email the school here: http/);
  assert.ok(!/I could take/.test(msg), "no days picked, no days line");
  assert.ok(!/Anika/.test(await page.locator(".asksheet").innerText()), "only dates, no other family's name");
  await page.locator(".asksheet .chip2", { hasText: "Tue 1 Dec" }).click();
  msg = await msgOf();
  assert.match(msg, /Mine is Thu 3 Dec\. I could take Tue 1 Dec\. Once we agree/);
  assert.ok(!/[–—]/.test(msg), "no dashes");
  assert.deepStrictEqual(errors, []);
  await page.context().close();
});
