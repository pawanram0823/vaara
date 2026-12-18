// Kriyothsava (Sat 12 Dec 2026) is over and off the parent planner, in a real browser on a phone-sized screen:
// no callout at the top, no carpool (strip, pop out, panel or ?carpool link), no workshop sign-ups, no flyer, no row
// in Coming up for you or More dates, on both class pages, even though the class data and the school's annual
// calendar still list it. The school's "Kriyothsava / Family Photo" on 19 Dec shows as Family Photo.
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
    async list() { return { blobs: Object.keys(d).map(key => ({ key })) }; },
  };
}
const origReq = Module.prototype.require;
Module.prototype.require = function (id) { return id === "@netlify/blobs" ? { getStore: fakeGetStore } : origReq.apply(this, arguments); };
const rotaFn = require("../netlify/functions/meal-rota.js");
const mealFn = require("../netlify/functions/communal-meal.js");
Module.prototype.require = origReq;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png" };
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
const carpoolCalls = [];
test.before(async () => {
  let chromium;
  try { ({ chromium } = require("playwright")); } catch (e) { return; }
  server = http.createServer((req, res) => {
    const p = req.url.split("?")[0];
    if (p === "/.netlify/functions/meal-rota") return lambda(rotaFn)(req, res);
    if (p === "/.netlify/functions/communal-meal") return lambda(mealFn)(req, res);
    if (p === "/.netlify/functions/carpool") { carpoolCalls.push(req.url); res.writeHead(200, { "Content-Type": "application/json" }); return res.end('{"open":true,"entries":[],"me":null}'); }
    if (p.startsWith("/.netlify/functions/")) { res.writeHead(200, { "Content-Type": "application/json" }); return res.end("{}"); }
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

// Both classes as the live data may hold them: the class's own events list Kriyothsava, and Paarijatha's sheet still
// words 19 Dec as "Kriyothsava / Family Photo". Brahmakamala also gets the school's annual calendar merged in.
function seedClasses() {
  stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {};
  const events = [
    { date: "2026-12-11", title: "Community Service Day", type: "event", half: true },
    { date: "2026-12-12", title: "Kriyothsava 2026 - Born to Move", type: "event" },
    { date: "2026-12-19", title: "Kriyothsava / Family Photo", type: "event" },
  ];
  const days = [{ date: "2026-12-14", child: "Anagha", weekday: "Mon", meals: 29 }, { date: "2026-12-15", child: "Anika", weekday: "Tue", meals: 29 }];
  stores["vaara-meal-rotas"]["kvhgc967"] = { school: "Brahmakamala", proposals: [], createdAt: 1, seeded: 1, days, events };
  stores["vaara-meal-rotas"]["4y97jjqg"] = { school: "Paarijatha", proposals: [], createdAt: 1, days, events };
}

async function openAt(when, url) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Kolkata", isMobile: true, hasTouch: true });
  await ctx.clock.setFixedTime(new Date(when));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  await page.route("**/sw.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
  await page.goto(`http://localhost:${port}${url}`);
  await page.waitForSelector("#nfyCard, #comingUp", { timeout: 15000 });
  await page.waitForTimeout(1500); // the carpool pop out used to come 900 ms after the page drew
  return page;
}

for (const [label, url] of [["Brahmakamala", "/brahmakamala"], ["Paarijatha", "/paarijatha"]]) {
  for (const when of ["2026-12-10T19:00:00+05:30", "2026-12-12T09:00:00+05:30"]) {
    test(`${label} on ${when.slice(0, 10)}: nothing about Kriyothsava anywhere on the page, no carpool`, async (t) => {
      if (!browser) return t.skip("no Chromium available");
      seedClasses();
      carpoolCalls.length = 0;
      const page = await openAt(when, url + "?carpool=1");
      // Screenshot first, so a failing run still leaves a picture of what parents would see.
      await page.screenshot({ path: path.join(require("os").tmpdir(), `${process.env.KRIYO_SHOT || "kriyo-gone"}-${label}-${when.slice(0, 10)}.png`), fullPage: true });
      const text = await page.locator("body").innerText();
      assert.ok(!/kriyothsava/i.test(text), "no Kriyothsava words:\n" + (text.match(/.{0,60}kriyothsava.{0,60}/i) || [""])[0]);
      assert.ok(!/carpool|Dapostar|Poi Workshop|Drum Circle|See flyer|event flow/i.test(text), "no carpool, sign-ups, flyer or flow");
      assert.strictEqual((await page.locator("#cpStrip").innerText()).trim(), "", "the top callout is empty");
      assert.strictEqual(await page.locator(".cpop, #carpool, .cp-go").count(), 0, "no carpool pop out, board or button");
      assert.deepStrictEqual(carpoolCalls, [], "the page never asks the carpool server");
      const html = await page.content();
      assert.ok(!/kriyothsava-12dec-flyer/.test(html.replace(/<form name="kriyo-workshop"[\s\S]*?<\/form>/, "")), "no flyer link");
      assert.deepStrictEqual(page.__errors, []);
      await page.context().close();
    });
  }
}

test("19 Dec shows nothing (Kriyothsava over, Family Photo taken off 18 Dec), and the rest of Coming up still works", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  seedClasses();
  const page = await openAt("2026-12-12T09:00:00+05:30", "/paarijatha");
  const cu = await page.locator("#nfyCard, #comingUp").allInnerTexts();
  assert.ok(!/family photo/i.test(cu.join("\n")), "the 19 Dec Family Photo is taken off");
  assert.ok(!/kriyothsava/i.test(cu.join("\n")), "no Kriyothsava");
  await page.locator("#meChips .chip2", { hasText: "Anagha" }).click();
  await page.waitForSelector("#yourDay .yours");
  assert.match(await page.locator("#yourDay").innerText(), /Mon 14 Dec/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});
