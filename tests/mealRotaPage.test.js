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
// phones get a list of rows (one per school day); the month grid is for wide screens
const row = (page, name) => page.locator(".row.has", { hasText: name });

test("two parents: seed a November calendar, propose a swap by moving a day, the other accepts", async (t) => {
  if (!browser) return t.skip("no Chromium available");

  // Parent 1 (Anagha) sets up the schedule
  const p1 = await openPage();
  await p1.goto(BASE() + "/meal-rota.html?setup=1");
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
  assert.match(await p1.locator(".row.mine").innerText(), /You/, "my own day is marked");
  // the first thing I see is my own day, with the swap button right there
  assert.match(await p1.locator("#yourDay").innerText(), /Fri 6 Nov/);
  assert.match(await p1.locator("#yourDay").innerText(), /Your family brings the meal/);

  // start a swap from the Your day card, pick Anika's day as the target
  await p1.locator("#yourDay button", { hasText: "Swap this day" }).click();
  await p1.waitForSelector("#swapHelp:visible");
  await row(p1, "Anika").click();                        // the target day
  await p1.waitForSelector(".sheet", { timeout: 5000 });
  assert.match(await p1.locator(".sheet").innerText(), /Swap these two days/);
  await p1.locator(".sheet button", { hasText: "Propose and message" }).click();
  // the proposal message is offered to send to Anika
  await p1.waitForSelector("#swapText");
  const msg = await p1.inputValue("#swapText");
  assert.match(msg, /take your .*12 Nov/);
  assert.match(msg, /take our .*6 Nov/);
  assert.match(msg, /\/rota\/[a-z0-9]{4,}/, "the message carries the clean share link");
  assert.ok(!/[–—]/.test(msg), "no en or em dashes");
  // names have NOT changed yet; both days show pending
  assert.strictEqual(await p1.locator(".row.pending").count(), 2, "both days show pending, nothing moved");
  assert.match(await p1.locator("#yourDay").innerText(), /Waiting for Anika/, "I see who I am waiting on");

  // Parent 2 (Anika) opens the same link, accepts the swap
  const p2 = await openPage();
  await p2.goto(url);
  await p2.waitForSelector("#months");
  await p2.selectOption("#mePick", "Anika");
  await p2.click("#meSave");
  await p2.waitForSelector("#meBadge");
  // the request is the first thing Anika sees, with Accept right on it
  assert.match(await p2.locator("#yourDay").innerText(), /Anagha's family would like your Thu 12 Nov/);
  await p2.locator("#yourDay button", { hasText: "Accept the swap" }).click();
  // the two names have traded for everyone: Anika's own day is now 6 Nov
  await p2.waitForFunction(() => /Fri 6 Nov/.test(document.querySelector("#yourDay").innerText));

  // Parent 1 reloads and sees the trade: opening 6 Nov shows it was Anagha's, now swapped
  await p1.reload();
  await p1.waitForSelector("#months");
  await row(p1, "Anika's family").click();
  await p1.waitForSelector(".sheet");
  assert.match(await p1.locator(".sheet").innerText(), /Swapped, was Anagha/, "the swap and its history show for the first parent too");
  await p1.locator(".sheet .x").click();

  assert.deepStrictEqual(p1.__errors, []);
  assert.deepStrictEqual(p2.__errors, []);
  await p1.context().close();
  await p2.context().close();
});

test("the calendar shows school events (holidays, stand-ups, half-days) alongside the meals", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  // seed a rota with a meal day and several school events directly through the function
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", school: "Brahmakamala",
      days: [{ date: "2026-11-06", child: "Anagha", weekday: "Fri", meals: 29 }],
      events: [
        { date: "2026-11-09", title: "Deepavali", type: "holiday" },
        { date: "2026-11-16", title: "Stand up Meeting", type: "standup" },
        { date: "2026-11-13", title: "Professional Development Day", type: "halfday", half: true },
      ] }),
  });
  const { id } = await res.json();
  const page = await openPage();
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#months");
  const text = await page.locator("#months").innerText();
  assert.match(text, /November 2026/);
  assert.match(text, /Anagha/, "the meal still shows");
  assert.match(text, /Deepavali/, "the holiday shows");
  assert.match(text, /Stand up Meeting/, "the stand-up shows");
  assert.match(text, /Professional Development Day/, "the half-day shows in full");
  assert.match(await page.locator(".legend").innerText(), /Holiday/, "there is a legend");
  // tapping the holiday day opens its detail
  await page.locator(".row.has", { hasText: "Deepavali" }).first().click();
  await page.waitForSelector(".sheet");
  assert.match(await page.locator(".sheet").innerText(), /Deepavali/, "tapping the day opens its detail");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("phone: one row per school day, names whole, no sideways scroll, no weekend clutter", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", school: "Brahmakamala", days: [
      { date: "2026-11-02", child: "Aryaveer", meals: 29 }, { date: "2026-11-11", child: "Niranthara", meals: 29 } ],
      events: [{ date: "2026-11-14", title: "Saturday workshop", type: "event" }] }),
  });
  const { id } = await res.json();
  const page = await openPage();
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector(".row.has");
  const names = await page.locator(".row .rname").allInnerTexts();
  assert.deepStrictEqual(names, ["Aryaveer's family", "Niranthara's family"], "full names, whole words");
  assert.strictEqual(await page.locator(".row.has").count(), 3, "two meal days plus the one weekend event, no empty weekend rows");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll");
  assert.strictEqual(await page.locator(".grid").first().isVisible(), false, "the cramped grid is hidden on a phone");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("wide screen keeps the month grid and hides the phone list", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }] }),
  });
  const { id } = await res.json();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  await ctx.clock.setFixedTime(new Date("2026-11-01T10:00:00+05:30"));
  const page = await ctx.newPage();
  await page.route(/fonts\.googleapis|umami/, r => r.abort());
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector(".cell.has");
  assert.strictEqual(await page.locator(".grid").first().isVisible(), true);
  assert.strictEqual(await page.locator(".rows").first().isVisible(), false);
  await ctx.close();
});

test("the bare page opens the class schedule: parents see the names first, never a setup form", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  // before any default schedule exists the organiser gets the setup form
  delete store["kvhgc967"];
  let page = await openPage();
  await page.goto(BASE() + "/meal-rota.html");
  await page.waitForSelector("#setup:visible");
  await page.context().close();
  // once the class schedule exists, the bare page shows it straight away
  store["kvhgc967"] = { school: "Brahmakamala", proposals: [], events: [], createdAt: 1,
    days: [{ date: "2026-11-06", child: "Anagha", original: "Anagha", weekday: "Fri", meals: 29, swapped: false },
           { date: "2026-11-12", child: "Anika", original: "Anika", weekday: "Thu", meals: 29, swapped: false }] };
  page = await openPage();
  await page.goto(BASE() + "/meal-rota.html");
  await page.waitForSelector("#months .row.has");
  assert.strictEqual(await page.locator("#setup").isVisible(), false, "no setup form for parents");
  const names = await page.locator(".row .rname").allInnerTexts();
  assert.deepStrictEqual(names, ["Anagha's family", "Anika's family"]);
  // the Copy link button gives the clean short link
  await page.click("#shareBtn");
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /\/rota\/kvhgc967$/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
  delete store["kvhgc967"];
});
