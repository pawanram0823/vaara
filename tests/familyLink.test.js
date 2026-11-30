// Family keys and the privacy promise, in a real browser: two phones, one family, and a stranger.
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
const ctxs = [];
async function phone() { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Kolkata" }); await ctx.clock.setFixedTime(new Date("2026-11-29T10:00:00+05:30")); ctxs.push(ctx); const p = await ctx.newPage(); p.__errors = []; p.on("pageerror", e => p.__errors.push(String(e))); return p; }
async function pick(p, id, name) {
  await p.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await p.waitForSelector("#meChips .chip2");
  await p.locator("#meChips .chip2", { hasText: name }).click();
  await p.waitForSelector("#meBadge:visible");
}
test.after(async () => { for (const c of ctxs) await c.close().catch(() => {}); });

test("first phone links the family; a stranger picking the same name can look but not change; the family link lets the second parent in", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const mum = await phone();
  await pick(mum, id, "Anagha");
  await mum.waitForSelector("#famLink");
  assert.strictEqual(await mum.locator(".famnote").count(), 0, "the first phone is not warned");
  const link = decodeURIComponent((await mum.locator("#famLink").getAttribute("href")).split("?text=")[1]);
  assert.match(link, /Keep it to yourselves/);
  const famUrl = link.match(/https?:\/\/\S+#family=\S+/)[0];

  // someone else's phone taps Anagha's name
  const other = await phone();
  await pick(other, id, "Anagha");
  await other.waitForSelector(".famnote");
  assert.match(await other.locator(".famnote").innerText(), /Anagha was set up on another phone first, so this phone can see the days but not change them/);
  await other.locator("#yourDay button", { hasText: "Swap this day" }).click();
  await other.locator(".swapopt", { hasText: "Anika" }).first().click();
  const ask = other.locator(".sheet button", { hasText: /^Ask on Vaara/ });
  if (await ask.count()) await ask.first().click(); else await other.locator(".sheet button.go, .sheet .btn.go").first().click();
  await other.waitForSelector("#err:visible");
  assert.match(await other.locator("#err").innerText(), /not linked to that family/);
  let r = await (await fetch(`${BASE()}/.netlify/functions/meal-rota?id=${id}`)).json();
  assert.deepStrictEqual(r.proposals, [], "nothing changed");
  assert.ok(!JSON.stringify(r).includes("families"), "no keys in what any phone receives");

  // dad opens the link mum sent
  const dad = await phone();
  await dad.goto(famUrl.replace(/^https?:\/\/[^/]+/, BASE()).replace("/rota/" + id, "/meal-rota.html?id=" + id));
  await dad.waitForSelector("#meBadge:visible");
  assert.match(await dad.locator("#meName").innerText(), /Anagha/);
  assert.ok(!/family=/.test(dad.url()), "the key is cleared from the address bar");
  await dad.waitForTimeout(400);
  assert.strictEqual(await dad.locator(".famnote").count(), 0, "dad's phone is linked, no warning");
  await dad.locator("#yourDay button", { hasText: "Swap this day" }).click();
  await dad.locator(".swapopt", { hasText: "Anika" }).first().click();
  const ask2 = dad.locator(".sheet button", { hasText: /^Ask on Vaara/ });
  if (await ask2.count()) await ask2.first().click(); else await dad.locator(".sheet button.go, .sheet .btn.go").first().click();
  await dad.waitForFunction(() => /Waiting for/.test((document.querySelector("#yourDay") || {}).innerText || ""), null, { timeout: 8000 }).catch(() => {});
  r = await (await fetch(`${BASE()}/.netlify/functions/meal-rota?id=${id}`)).json();
  assert.strictEqual(r.proposals.length, 1, "the linked phone can ask for a swap");
  for (const p of [mum, other, dad]) assert.deepStrictEqual(p.__errors, []);
});

test("the privacy button opens five plain points, true of the page, no dashes", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const p = await phone();
  await p.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await p.click("#privBtn");
  await p.waitForSelector(".sheet .privlist");
  assert.strictEqual(await p.locator(".sheet .privlist li").count(), 5);
  const txt = await p.locator(".sheet").innerText();
  for (const w of [/Hidden from Google/, /Only first names and meal days/, /Only your family can change your days/, /No sign-up, no ads, nothing sold/, /Coming next: a class code/]) assert.match(txt, w);
  assert.ok(!/[–—]/.test(txt));
  await p.screenshot({ path: require("path").join(require("os").tmpdir(), "privacy.png") });
  assert.deepStrictEqual(p.__errors, []);
});
