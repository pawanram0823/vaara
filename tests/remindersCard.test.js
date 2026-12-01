// The reminders card: one tap to turn on, Settings tucked away and saved on tap, and the one-week New line.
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
// A phone that already has reminders on: the browser's push subscription is faked, and saves are captured.
async function phoneWithReminders(seedStorage) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Kolkata" });
  await ctx.clock.setFixedTime(new Date("2026-12-01T10:00:00+05:30"));
  await ctx.addInitScript((seed) => {
    for (const k of Object.keys(seed)) localStorage.setItem(k, seed[k]);
    const fakeSub = { endpoint: "https://push.example/x", toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "a", auth: "b" } }; } };
    const reg = { pushManager: { getSubscription: async () => fakeSub } };
    Object.defineProperty(navigator, "serviceWorker", { value: { ready: Promise.resolve(reg), register: async () => reg }, configurable: true });
    window.PushManager = window.PushManager || function () {}; window.Notification = window.Notification || function () {};
  }, seedStorage);
  const page = await ctx.newPage();
  page.__saves = [];
  await page.route(/parent-reminder-save/, async (r) => { page.__saves.push(JSON.parse(r.request().postData() || "{}")); await r.fulfill({ contentType: "application/json", body: '{"ok":true}' }); });
  return page;
}

test("a phone that already had reminders: its time stays, one line says what changed, Settings save on tap", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const STATE = (await (await fetch(`${BASE()}/meal-rota.html`)).text()).match(/var STORAGE_KEY = "([^"]+)"/)[1];
  const page = await phoneWithReminders({ [STATE]: "on", ["vaara_rota_me_" + id]: '["Anagha"]', "vaara-notify-time": "20:00", "vaara-notify-lead": "2" });
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#notifySummary");
  const card = await page.locator("#notifyCard").innerText();
  assert.match(card, /Reminders on,\s*8:00 PM, 2 days before/, "one line, their own time is kept");
  assert.match(card, /New: reminders now include stand-ups, PTMs and class events\./);
  assert.strictEqual(await page.locator("#notifySettings").getAttribute("open"), null, "settings are tucked away");
  assert.strictEqual(await page.locator("#notifySave").count(), 0, "no Save button");
  await page.locator("#notifySettings summary").click();
  assert.match(await page.locator("#notifyLong").innerText(), /one message at 8:00 PM, 2 days before, when something is coming up for Anagha\. Nothing on quiet days\./);
  await page.locator('input[name="notifyScope"][value="essentials"]').check();
  await page.waitForFunction(() => /Saved\./.test(document.getElementById("notifySaved").textContent));
  const last = page.__saves[page.__saves.length - 1];
  assert.strictEqual(last.scope, "essentials");
  assert.strictEqual(last.time, "20:00"); assert.strictEqual(last.leadDays, 2);
  assert.match(await page.locator("#notifySummary").innerText(), /Only the essentials\./);
  await page.selectOption("#notifyTime", "19:00");
  await page.waitForFunction((n) => true, null);
  await page.waitForTimeout(300);
  assert.strictEqual(page.__saves[page.__saves.length - 1].time, "19:00");
  assert.ok(!/[–—]/.test(await page.locator("#notifyCard").innerText()), "no dashes");
  await page.locator("#notifyCard").screenshot({ path: require("path").join(require("os").tmpdir(), "reminders-on.png") });
  await page.context().close();
});

test("the New line is gone after a week, and a phone that turns reminders on after the change never sees it", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const STATE = (await (await fetch(`${BASE()}/meal-rota.html`)).text()).match(/var STORAGE_KEY = "([^"]+)"/)[1];
  const old = String(new Date("2026-11-23T10:00:00+05:30").getTime());
  const p1 = await phoneWithReminders({ [STATE]: "on", "vaara-notify-new-seen": old });
  await p1.goto(`${BASE()}/meal-rota.html?id=${id}`); await p1.waitForSelector("#notifySummary");
  assert.strictEqual(await p1.locator("#notifyNew").count(), 0);
  await p1.context().close();
  const p2 = await phoneWithReminders({ [STATE]: "on", "vaara-notify-new-seen": "new" });
  await p2.goto(`${BASE()}/meal-rota.html?id=${id}`); await p2.waitForSelector("#notifySummary");
  assert.strictEqual(await p2.locator("#notifyNew").count(), 0);
  await p2.context().close();
});

test("before turning on: one card, one button", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#notifyBtn");
  const card = await page.locator("#notifyCard").innerText();
  assert.match(card, /Never miss a school date/);
  assert.match(card, /One message the evening before, only when something is coming\./);
  assert.strictEqual(await page.locator("#notifyBtn").innerText(), "Turn on reminders");
  assert.strictEqual(await page.locator("#notifyCard select").count(), 0, "nothing to fill in");
  await ctx.close();
});
