// The Saved page in a real browser: a picture that arrived through the share inbox is uploaded and
// shown, "Find dates" reads it and offers the dates, adding them goes to the family calendar, and a
// refused save shows its reason instead of emptying the list.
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
    async get(k, o) { if (d[k] === undefined) return null; return o && o.type === "arrayBuffer" ? d[k] : JSON.parse(JSON.stringify(d[k])); },
    async setJSON(k, v) { d[k] = JSON.parse(JSON.stringify(v)); },
    async set(k, v) { d[k] = v; },
    async delete(k) { delete d[k]; },
  };
}
const orig = Module.prototype.require;
Module.prototype.require = function (id) { return id === "@netlify/blobs" ? { getStore: fakeGetStore } : orig.apply(this, arguments); };
const savedFn = require("../netlify/functions/saved.js");
Module.prototype.require = orig;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
let server, port, browser;
test.before(async () => {
  let chromium; try { ({ chromium } = require("playwright")); } catch (e) { return; }
  server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x"), p = u.pathname;
    if (p === "/.netlify/functions/saved") {
      const chunks = []; req.on("data", (c) => chunks.push(c));
      return req.on("end", async () => {
        const out = await savedFn.handler({ httpMethod: req.method, headers: req.headers, queryStringParameters: Object.fromEntries(u.searchParams), body: Buffer.concat(chunks).toString() });
        res.writeHead(out.statusCode, out.headers || {}); res.end(out.isBase64Encoded ? Buffer.from(out.body, "base64") : out.body);
      });
    }
    const f = path.join(root, p === "/saved" ? "saved.html" : p);
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, r)); port = server.address().port;
  for (const exe of [undefined, "/opt/pw-browsers/chromium"]) { try { browser = await chromium.launch(exe ? { executablePath: exe } : {}); break; } catch (e) {} }
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

async function open(extra) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.__errors = []; page.on("pageerror", (e) => page.__errors.push(String(e)));
  await page.route(/fonts\.g/, (r) => r.abort());
  if (extra) await extra(page, ctx);
  return page;
}

test("a picture from the share inbox is saved and shown, dates are found and added to the family calendar", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const calls = { parse: [], cal: [] };
  const page = await open(async (pg) => {
    await pg.route("**/functions/calendar-parse", async (r) => {
      calls.parse.push(JSON.parse(r.request().postData()));
      r.fulfill({ contentType: "application/json", body: JSON.stringify({ events: [
        { kind: "parent", who: "p1", title: "Sports Day", date: "2026-12-05", endDate: null, start: "09:00", end: null, needsParent: false },
        { kind: "parent", who: "p1", title: "PTM", date: "2026-12-09", endDate: null, start: null, end: null, needsParent: false }], dropped: 0, notes: "" }) });
    });
    await pg.route("**/functions/family-calendar", async (r) => { calls.cal.push(JSON.parse(r.request().postData())); r.fulfill({ contentType: "application/json", body: JSON.stringify({ added: 2 }) }); });
  });
  await page.goto(`http://localhost:${port}/saved.html?files=1`);
  // the worker would have put the picture in the inbox before sending the person here
  await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const c = await caches.open("vaara-share-inbox");
    await c.put("/__inbox/1", new Response(new Blob([bin], { type: "image/png" }), { headers: { "Content-Type": "image/png", "X-File-Name": encodeURIComponent("school circular.png") } }));
  }, PNG.toString("base64"));
  await page.evaluate(() => localStorage.setItem("vaara_family_calendar_id", "abcdefghij12"));
  await page.reload(); // the page now finds a picture waiting
  await page.goto(`http://localhost:${port}/saved.html?files=1`);
  await page.waitForSelector(".item .thumb");
  assert.match(await page.locator(".item .ttl").innerText(), /school circular\.png/);
  assert.strictEqual(await page.evaluate(() => caches.open("vaara-share-inbox").then((c) => c.keys()).then((k) => k.length)), 0, "the inbox is emptied once uploaded");
  const src = await page.locator(".item .thumb").getAttribute("src");
  const served = await page.evaluate((u) => fetch(u).then((r) => r.headers.get("content-type")), src);
  assert.match(served, /image/, "the saved picture is served back");

  await page.click(".readit");
  await page.waitForSelector(".found .d");
  assert.strictEqual(calls.parse.length, 1);
  assert.strictEqual(calls.parse[0].mode, "image");
  assert.match(calls.parse[0].today, /^\d{4}-\d{2}-\d{2}$/);
  const found = await page.locator(".found").innerText();
  assert.match(found, /Sports Day/); assert.match(found, /PTM/);
  assert.match(await page.locator(".addcal").innerText(), /Add 2 dates/);

  await page.click(".addcal");
  await page.waitForFunction(() => /Added to the family calendar/.test(document.querySelector(".found").innerText));
  assert.strictEqual(calls.cal.length, 1);
  assert.strictEqual(calls.cal[0].action, "addEvents");
  assert.strictEqual(calls.cal[0].id, "abcdefghij12");
  assert.deepStrictEqual(calls.cal[0].events.map((e) => e.title), ["Sports Day", "PTM"]);
  // it stays added after a reload
  await page.reload();
  await page.waitForSelector(".found");
  assert.match(await page.locator(".found").innerText(), /Added to the family calendar/);
  assert.strictEqual(await page.locator(".readit").count(), 0);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a refused save shows the reason and keeps the list; a file that is too big is turned away", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await open();
  await page.goto(`http://localhost:${port}/saved.html`);
  await page.waitForSelector("#addInput");
  await page.fill("#addInput", "https://example.com/keep-me");
  await page.click("#addBtn");
  await page.waitForSelector(".item");
  // the server refuses the next save
  await page.route("**/functions/saved", (r) => r.request().method() === "POST"
    ? r.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "That file is too big. 4 MB at most." }) }) : r.continue());
  await page.fill("#addInput", "another");
  await page.click("#addBtn");
  await page.waitForFunction(() => /too big/.test(document.getElementById("toast").textContent));
  assert.strictEqual(await page.locator(".item").count(), 1, "the saved list is not emptied by a refused save");
  assert.ok(!/^Saved$/.test(await page.locator("#toast").innerText()), "it does not say Saved");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("without a family calendar, adding dates sends the person to set one up instead of failing", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await open(async (pg) => {
    await pg.route("**/functions/calendar-parse", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ events: [{ kind: "parent", who: "p1", title: "Picnic", date: "2026-12-12", endDate: null, start: null, end: null }] }) }));
  });
  await page.goto(`http://localhost:${port}/saved.html`);
  await page.fill("#addInput", "Class picnic on 12 December at the park, bring a mat");
  await page.click("#addBtn");
  await page.click(".readit");
  await page.waitForSelector(".addcal");
  await page.click(".addcal");
  await page.waitForFunction(() => /family calendar first/.test(document.getElementById("toast").textContent));
  await page.context().close();
});
