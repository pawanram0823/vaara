// Next for you: the one card at the top that lists what needs this parent soon, in a real browser.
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

test("Next for you: pickup changes first, then your own turn, then whole-class events; far-off things wait", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const page = await openAt("2026-11-29T10:00:00+05:30");
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#nfyCard");
  let r = await rows(page);
  assert.strictEqual(r.length, 3, r.join("\n"));
  assert.match(r[0], /Half day.*Community Service Day.*in 12 days.*Pick up at 11:30 am/i);
  assert.match(r[1], /Whole class.*Kriyothsava 2026.*in 13 days/i);
  assert.match(r[2], /Whole class.*Family Photo.*Photo day for the class\./i);
  assert.ok(!/Dress them/i.test(r.join(" ")), "no dress line");
  assert.ok(!r.join(" ").includes("Christmas"), "no school over Christmas is 25 days away, not yet");
  assert.ok(!r.join(" ").includes("PTM"));
  assert.match(await page.locator("#nfyCard").innerText(), /Pick your child above to add your meal day/);

  await page.locator("#meChips .chip2", { hasText: "Anagha" }).click();
  await page.waitForSelector("#nfyCard .nfy-row >> text=Your meal day");
  r = await rows(page);
  assert.strictEqual(r.length, 4, r.join("\n"));
  assert.match(r[0], /Community Service Day/, "a pickup change comes before your own turn");
  assert.match(r[1], /Your turn.*Your meal day.*in 4 days.*Thu 3 Dec.*brings the meal for 29 children\. Bring: Rice, dal/i);
  assert.match(r[2], /Kriyothsava/);
  assert.ok(!r.join(" ").includes("Anika"), "only this family's turn");
  assert.strictEqual(await page.locator("#nfyCard .cal", { hasText: "Calendar" }).count(), 4, "every item can go in the calendar");
  assert.strictEqual(await page.locator("#nfyCard a", { hasText: /^Remind me$/ }).count(), 4, "every item can be sent to yourself on WhatsApp");
  assert.strictEqual(await page.locator("#nfyCard a", { hasText: "Send to family" }).count(), 4, "and to someone at home");
  const meal = decodeURIComponent((await page.locator("#nfyCard .nfy-row", { hasText: "Your meal day" }).locator("a", { hasText: "Send to family" }).getAttribute("href")).split("?text=")[1]);
  assert.match(meal, /^Please note: Anagha's meal day on Thu 3 Dec\. Your family brings the meal for 29 children\. Bring: Rice, dal\. /);
  const half = decodeURIComponent((await page.locator("#nfyCard .nfy-row", { hasText: "Community Service Day" }).locator("a", { hasText: /^Remind me$/ }).getAttribute("href")).split("?text=")[1]);
  assert.match(half, /^Reminder: Half day: Community Service Day on Fri 11 Dec\. Pick up at 11:30 am\. /);
  assert.ok(!/[\u2013\u2014]/.test(meal + half), "no dashes");
  const mealRow = page.locator("#nfyCard .nfy-row", { hasText: "Your meal day" });
  assert.strictEqual(await mealRow.locator("a", { hasText: "BigBasket" }).count(), 1, "shops on the meal day");
  assert.strictEqual(await mealRow.locator("a", { hasText: "Instamart" }).count(), 1);
  assert.strictEqual(await page.locator("#nfyCard .nfy-row", { hasText: "Kriyothsava" }).locator("a", { hasText: "BigBasket" }).count(), 0, "not on other items");
  const all = await page.locator("#nfyCard").innerText();
  assert.ok(!/[–—]/.test(all), "no dashes");
  assert.ok(await page.evaluate(() => { const n = document.getElementById("nextForYou"), y = document.getElementById("yourDay"); return !!(n.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING); }), "the card sits above Your day");
  await page.screenshot({ path: path.join(require("os").tmpdir(), "nfy.png"), fullPage: false });

  // tapping a row opens that day's details
  await page.locator("#nfyCard .nfy-row .nfy-t", { hasText: "Kriyothsava" }).click();
  await page.waitForSelector(".sheet");
  assert.match(await page.locator(".sheet").innerText(), /Kriyothsava/);
  await page.context().close();
});

test("Next for you: anything today or tomorrow goes to the top, whatever it is", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const page = await openAt("2026-12-02T10:00:00+05:30");
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#meChips .chip2");
  await page.locator("#meChips .chip2", { hasText: "Anagha" }).click();
  await page.waitForSelector("#nfyCard .nfy-row >> text=Your meal day");
  const r = await rows(page);
  assert.match(r[0], /Your meal day.*tomorrow/, r.join("\n"));
  assert.match(r[1], /Community Service Day/);
  await page.context().close();
});

test("Next for you: a quiet stretch says so instead of an empty box", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const page = await openAt("2027-01-27T10:00:00+05:30");
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#nfyCard");
  assert.match(await page.locator("#nfyCard").innerText(), /Nothing needs you in the next three weeks\./);
  await page.context().close();
});
