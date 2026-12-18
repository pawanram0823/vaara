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
        { date: "2026-12-12", title: "Sports Day 2026", type: "event" },
        { date: "2026-12-19", title: "Family Photo", type: "event" },
        { date: "2026-12-24", title: "Christmas Holidays", type: "holiday" },
        { date: "2026-12-25", title: "Christmas Holidays", type: "holiday" },
        { date: "2027-01-09", title: "PTM", type: "meeting" },
      ] }) });
  return (await r.json()).id;
}
const rows = async (page) => (await page.locator("#nfyCard .nfy-row").allInnerTexts()).map(t => t.replace(/\s+/g, " "));

test("Coming up for you: short rows, pickup changes first, then whole-class events; far-off things wait; a tap opens the buttons", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const page = await openAt("2026-11-29T10:00:00+05:30");
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#nfyCard");
  let r = await rows(page);
  assert.strictEqual(r.length, 3, r.join("\n"));
  assert.match(r[0], /11 FRI.*Community Service Day.*Pick up at 11:30.*Half day/i);
  assert.match(r[1], /Sports Day 2026.*Whole class.*Event/i);
  assert.match(r[2], /Family Photo/i);
  assert.ok(!r.join(" ").includes("Christmas"), "no school over Christmas is 25 days away, not yet");
  assert.ok(!r.join(" ").includes("PTM"));
  assert.match(await page.locator("#nfyCard h2").innerText(), /Coming up for you/);
  assert.match(await page.locator("#nfyCard").innerText(), /Pick your child above to add your meal day/);
  assert.ok(await page.evaluate(() => [...document.querySelectorAll("#nfyCard .nfy-more")].every(m => m.offsetParent === null)), "rows are short until tapped");

  await page.locator("#meChips .chip2", { hasText: "Anagha" }).click();
  await page.waitForSelector("#yourDay .yours");
  r = await rows(page);
  assert.strictEqual(r.length, 3, "the meal day is not repeated: it is the Your day card above\n" + r.join("\n"));
  assert.ok(!/meal day/i.test(r.join(" ")));
  assert.match(await page.locator("#yourDay").innerText(), /Thu 3 Dec[\s\S]*for 29 children[\s\S]*Bring by 8:45 with Anagha[\s\S]*Rice[\s\S]*dal[\s\S]*Send grocery list on WhatsApp/i);
  assert.ok(await page.evaluate(() => { const y = document.getElementById("yourDay"), n = document.getElementById("nextForYou"); return !!(y.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING); }), "Your day sits above Coming up for you");

  // a tap opens the row: what to do, WhatsApp to yourself or family, calendar, and the whole day
  const half = page.locator("#nfyCard .nfy-row", { hasText: "Community Service Day" });
  await half.locator(".nfy-t").click();
  assert.strictEqual(await half.getAttribute("aria-expanded"), "true");
  assert.match(await half.innerText(), /in 12 days.*Fri 11 Dec[\s\S]*Pick up at 11:30 am\./i);
  const msg = decodeURIComponent((await half.locator("a", { hasText: /^Remind me$/ }).getAttribute("href")).split("?text=")[1]);
  assert.match(msg, /^Reminder: Half day: Community Service Day on Fri 11 Dec\. Pick up at 11:30 am\. /);
  assert.strictEqual(await half.locator("a", { hasText: "Send to family" }).count(), 1);
  assert.strictEqual(await half.locator(".cal", { hasText: "Calendar" }).count(), 1);
  const all = await page.locator("#nfyCard").innerText();
  assert.ok(!/[\u2013\u2014]/.test(all + msg), "no dashes");
  await page.screenshot({ path: path.join(require("os").tmpdir(), "nfy.png"), fullPage: false });

  // See the whole day opens that day's details
  const kri = page.locator("#nfyCard .nfy-row", { hasText: "Sports Day" });
  await kri.locator(".nfy-t").click();
  await kri.locator(".nfy-day").click();
  await page.waitForSelector(".sheet");
  assert.match(await page.locator(".sheet").innerText(), /Sports Day/);
  await page.context().close();
});

test("Coming up for you, 18 Dec: Tue 22 Dec shows as the last school day, a full day, then holidays from Wed 23 Dec", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  // 18 Dec 2026, the school by phone: 22 Dec is the last working day, a full day; holidays start 23 Dec
  const id = await makeClass();
  const page = await openAt("2026-12-18T10:00:00+05:30");
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#nfyCard");
  const r = await rows(page);
  const i22 = r.findIndex(x => /22 TUE/.test(x)), i23 = r.findIndex(x => /23 WED/.test(x));
  assert.ok(i22 >= 0 && i23 > i22, r.join("\n"));
  assert.match(r[i22], /Last school day before the holidays.*Full day, usual pickup.*Full day/i);
  assert.match(r[i23], /Christmas Holidays.*No school/i);
  assert.ok(!/half day|11:30/i.test(r[i22] + r[i23]), "no half day on 22 or 23 Dec");
  assert.match(await page.locator("body").innerText(), /Tue 22 Dec is the last school day, and it is a full day\./);
});

test("Coming up for you: anything today or tomorrow goes to the top and says so", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const page = await openAt("2026-12-10T10:00:00+05:30");
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#nfyCard .nfy-row");
  const r = await rows(page);
  assert.match(r[0], /Community Service Day.*Tomorrow/, r.join("\n"));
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

test("School update stays on the first screen for a returning parent, also when a reminder opens Your day", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = await makeClass();
  const page = await openAt("2026-12-18T10:00:00+05:30");
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.locator("#meChips .chip2", { hasText: "Anagha" }).click();
  const topOf = () => page.evaluate(() => { const b = document.querySelector("#topNotice .topnotice"); return b ? b.getBoundingClientRect().top : null; });
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#topNotice .topnotice");
  let y = await topOf();
  assert.ok(y !== null && y >= 0 && y < 200, "update box near the top: " + y);
  await page.goto(`${BASE()}/meal-rota.html?id=${id}&from=reminder&go=yourday`);
  await page.waitForSelector("#topNotice .topnotice");
  await page.waitForTimeout(1500);
  y = await topOf();
  assert.ok(y !== null && y >= -2 && y < 200, "update box still on screen after a reminder tap: " + y);
  await page.context().close();
});
