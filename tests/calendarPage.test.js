// Family calendar page, end to end in a real browser: the real page talks to the
// real family-calendar and calendar-parse functions. Only two things are fake:
// storage (in memory) and the reading model (a canned answer). So this proves
// the whole flow works; it does NOT prove a real model reads a real school file
// well, or that Netlify Blobs behaves the same as the in-memory fake.
// Skips (does not fail) when no Chromium is available.
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const root = path.join(__dirname, "..");
const stores = {};
function fakeGetStore({ name }) {
  stores[name] = stores[name] || {};
  const d = stores[name];
  return {
    async get(k) { return d[k] !== undefined ? JSON.parse(JSON.stringify(d[k])) : null; },
    async setJSON(k, v) { d[k] = JSON.parse(JSON.stringify(v)); },
    async delete(k) { delete d[k]; },
  };
}
const orig = Module.prototype.require;
Module.prototype.require = function (id) { return id === "@netlify/blobs" ? { getStore: fakeGetStore } : orig.apply(this, arguments); };
const calFn = require("../netlify/functions/family-calendar.js");
const parseFn = require("../netlify/functions/calendar-parse.js");
const feedFn = require("../netlify/functions/calendar-feed.js");
const sheetFn = require("../netlify/functions/calendar-sheet.js");
const sheetLib = require("../netlify/functions/_sheet-fetch.js");
Module.prototype.require = orig;
const fetchLib = require("../netlify/functions/_calendar-fetch.js");

let modelAnswer = { events: [] };
parseFn._setCallerForTest(async () => ({ text: JSON.stringify(modelAnswer) }));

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
    if (p === "/.netlify/functions/family-calendar") return lambda(calFn)(req, res);
    if (p === "/.netlify/functions/calendar-parse") return lambda(parseFn)(req, res);
    if (p === "/.netlify/functions/calendar-sheet") return lambda(sheetFn)(req, res);
    const m = p.match(/^\/cal\/([a-z0-9]{12})\/([A-Za-z0-9_-]+)\/vaara\.ics$/); // the same rewrite netlify.toml makes
    if (m) { req.url = "/x?id=" + m[1] + "&t=" + m[2]; return lambda(feedFn)(req, res); }
    const f = path.join(root, p === "/" ? "index.html" : p);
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

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Kolkata", permissions: ["clipboard-read", "clipboard-write"], acceptDownloads: false });
  await ctx.clock.setFixedTime(new Date("2026-10-28T10:00:00+05:30"));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  await page.route(/fonts\.googleapis|umami|cdnjs/, r => r.abort());
  return page;
}
const BASE = () => `http://localhost:${port}`;
async function createCalendar(page, a = "Pawan", b = "Vidya", kid = "Anagha") {
  await page.goto(BASE() + "/calendar.html");
  await page.fill("#n1", a); await page.fill("#n2", b); await page.fill("#kid", kid);
  await page.click("#mk");
  await page.waitForSelector("#status");
  return new URL(page.url()).searchParams.get("id");
}
async function quickAdd(page, text, who) {
  await page.click('[data-mode="quick"]');
  await page.fill("#qtext", text);
  await page.click(`#qwho [data-who="${who}"]`);
  await page.click("#qgo");
  await page.waitForSelector("#rvadd");
  await page.click("#rvadd");
  await page.waitForSelector("#rvadd", { state: "detached" });
}
const text = (page, sel) => page.locator(sel).innerText();

test("two parents line up a PTM: add school and work entries, see the clash, assign, partner sees it", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  const id = await createCalendar(page);
  assert.match(id, /^[a-z0-9]{12}$/);
  assert.match(await text(page, ".banner"), /Send the link to Vidya/);

  await quickAdd(page, "Board meeting Friday 3:30 to 4:30pm", "p1");
  await quickAdd(page, "PTM Friday 4pm", "school");

  let status = await text(page, "#status");
  assert.match(status, /PTM/);
  assert.match(status, /Not decided/);
  assert.match(status, /Pawan: busy, Board meeting 3:30pm/);
  assert.match(status, /Vidya: free/);

  await page.click('[data-assign="p1"]');
  await page.waitForFunction(() => /Pawan is busy then/.test(document.querySelector("#status").innerText));
  await page.click('[data-assign="p2"]');
  await page.waitForFunction(() => /Sorted/.test(document.querySelector("#status").innerText));
  status = await text(page, "#status");
  assert.match(status, /Vidya/);
  assert.ok(!/Pawan is busy then/.test(status));

  // The partner opens the same link on another device and sees the same thing.
  const partner = await newPage();
  await partner.goto(`${BASE()}/calendar.html?id=${id}`);
  await partner.waitForSelector("#status");
  assert.match(await text(partner, "#status"), /PTM/);
  assert.match(await text(partner, "#status"), /Sorted/);
  assert.deepStrictEqual(page.__errors, []);
  assert.deepStrictEqual(partner.__errors, []);
  await page.context().close(); await partner.context().close();
});

test("the holiday list upload is the first thing a parent sees, with no tab to find", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  assert.equal(await page.isVisible("#sfile"), true);
  assert.equal(await page.isVisible("#stext"), true);
  assert.equal(await page.isVisible("#sgo"), true);
  assert.match(await text(page, "#add"), /holiday list/i);
});

test("pasting a Google Sheets link reads the sheet, skips months already over, and shows entries to check", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  // SheetJS comes from a CDN, which the tests block. A tiny stand-in with the same calls
  // lets the page's own code run: one tab per month, text per tab.
  await page.route(/cdnjs.*xlsx/, r => r.fulfill({ contentType: "text/javascript", body:
    'window.XLSX={read:function(){return{SheetNames:["June 2026","November 2026"],Sheets:{"June 2026":{__t:"OLDJUNEROW"},"November 2026":{__t:"9 November 2026,Monday,Deepavali"}}}},utils:{sheet_to_csv:function(w){return w.__t}}};' }));
  let asked = null, sawText = "";
  sheetLib._setFetcherForTest(async (u) => { asked = u; return Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from("x")]); });
  t.after(() => { parseFn._setCallerForTest(async () => ({ text: JSON.stringify(modelAnswer) })); });
  parseFn._setCallerForTest(async (content) => { sawText = content[0].text; return { text: JSON.stringify({ events: [{ title: "Deepavali", date: "2026-11-09", endDate: null, start: null, end: null, needsParent: false }], notes: "" }) }; });
  await page.fill("#surl", "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde/edit?gid=291461478#gid=291461478");
  await page.click("#sgo");
  await page.waitForSelector("#review .rv");
  assert.equal(await page.inputValue(".rv-title"), "Deepavali");
  assert.match(asked, /^https:\/\/docs\.google\.com\/spreadsheets\/d\/1AbCdEf.*\/export\?format=xlsx$/, "the server fetched the export address");
  assert.ok(sawText.includes("Deepavali"), "this month onward is sent to the reader");
  assert.ok(!sawText.includes("OLDJUNEROW"), "a month that is already over is not sent");
  await page.click("#rvadd");
  await page.waitForSelector("#rvadd", { state: "detached" });
  await page.click("#nextwk");
  assert.match(await text(page, "#status"), /Deepavali/, "9 Nov is in the week after this one");
});

test("a private sheet or a wrong link gets a plain message, not a failure", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  sheetLib._setFetcherForTest(async () => Buffer.from("<html>Sign in</html>"));
  await page.fill("#surl", "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde/edit");
  await page.click("#sgo");
  await page.waitForFunction(() => /Anyone with the link/.test(document.getElementById("sstat").innerText));
  assert.match(await text(page, "#sstat"), /could not open that sheet/i);
  await page.fill("#surl", "https://example.com/not-a-sheet");
  await page.click("#sgo");
  await page.waitForFunction(() => /does not look like a Google Sheets link/.test(document.getElementById("sstat").innerText));
  assert.equal(await page.isEnabled("#sgo"), true, "the button comes back so the parent can try again");
  assert.equal(page.__errors.length, 0, page.__errors.join("|"));
});

test("a parent is told the one next thing to do, step by step", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  assert.match(await text(page, "#next"), /Add the school's dates/, "step 1 first");
  assert.equal(await page.isVisible("#nextgo"), true);
  await quickAdd(page, "PTM Friday 4pm", "school");
  assert.match(await text(page, "#next"), /Send it to Vidya/, "step 2 once the school dates are in");
  await page.evaluate(() => { document.getElementById("nextshare").addEventListener("click", e => e.preventDefault()); });
  await page.click("#nextshare");
  await page.waitForFunction(() => /Add your own calendar/.test(document.getElementById("next").innerText));
  assert.match(await text(page, "#next"), /Add your own calendar/, "step 3 once it has been sent");
});

test("a sentence with no date is flagged and cannot be added until it has one", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await page.click('[data-mode="quick"]');
  await page.fill("#qtext", "something vague");
  await page.click("#qgo");
  await page.waitForSelector("#rvadd");
  assert.match(await text(page, "#review"), /could not find a date/);
  await page.click("#rvadd");
  assert.match(await text(page, "#rverr"), /needs a title and a date/);
  await page.fill(".rv-date", "2026-11-12");
  await page.click("#rvadd");
  await page.waitForSelector("#rvadd", { state: "detached" });
  assert.match(await text(page, "#status"), /something vague/);
  await page.context().close();
});

test("school schedule: the model's answer is shown for checking, edited, and only ticked entries are added", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  modelAnswer = { events: [
    { title: "PTM", date: "2026-11-05", start: "16:00", end: "17:00", needsParent: true },
    { title: "Diwali break", date: "2026-11-09", endDate: "2026-11-13", needsParent: false },
    { title: "Annual day", date: "2026-12-05", start: "10:00", needsParent: true },
  ], notes: "One date was unclear" };
  const page = await newPage();
  await createCalendar(page);
  await page.click('[data-mode="school"]');
  await page.fill("#stext", "Nov 5 PTM 4pm to 5pm. Nov 9 to 13 Diwali break. Dec 5 Annual day 10am.");
  await page.click("#sgo");
  await page.waitForSelector("#rvadd");
  const review = await text(page, "#review");
  assert.match(review, /Found 3 entries/);
  assert.match(review, /One date was unclear/);
  assert.match(review, /Runs until/);
  await page.locator(".rv-inc").nth(2).uncheck(); // leave out the annual day
  await page.locator(".rv-title").nth(0).fill("PTM with class teacher");
  await page.click("#rvadd");
  await page.waitForSelector("#rvadd", { state: "detached" });
  const status = await text(page, "#status");
  assert.match(status, /PTM with class teacher/);
  assert.ok(!/Annual day/.test(status), "an unticked entry is not added");
  assert.ok(!/Diwali break/.test(status.split("Who is going")[1].split("Sorted")[0]), "a holiday needs no parent, so it is not in the decisions list");
  await page.click("#nextwk"); await page.click("#nextwk"); // this week is 26 Oct, so two clicks reach 9 Nov
  assert.match(await text(page, "#status"), /Diwali break/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a model failure is explained in plain words and nothing is added", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  parseFn._setCallerForTest(async () => ({ error: "timeout" }));
  const page = await newPage();
  await createCalendar(page);
  await page.click('[data-mode="school"]');
  await page.fill("#stext", "Nov 5 PTM");
  await page.click("#sgo");
  await page.waitForFunction(() => /took too long/.test(document.querySelector("#sstat").innerText));
  assert.strictEqual(await page.locator("#rvadd").count(), 0);
  parseFn._setCallerForTest(async () => ({ text: JSON.stringify(modelAnswer) }));
  await page.context().close();
});

test("a calendar file adds one parent's busy time, with titles hidden by default", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await page.click('[data-mode="ics"]');
  await page.click('[data-iwho="p2"]');
  const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:Salary review with Meera", "DTSTART:20261104T043000Z", "DTEND:20261104T053000Z", "END:VEVENT",
    "BEGIN:VEVENT", "SUMMARY:Second Tuesday", "DTSTART:20261110T100000", "DTEND:20261110T110000", "RRULE:FREQ=MONTHLY;BYDAY=2TU", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  await page.setInputFiles("#ifile", { name: "work.ics", mimeType: "text/calendar", buffer: Buffer.from(ics) });
  await page.click("#igo");
  await page.waitForSelector("#rvadd");
  const review = await text(page, "#review");
  assert.match(review, /Skipped 1 unusual repeating meeting/);
  assert.ok(!/Salary/.test(await page.content()), "the private title never reaches the page");
  assert.strictEqual(await page.locator(".rv-title").first().inputValue(), "Busy");
  assert.strictEqual(await page.locator(".rv-start").first().inputValue(), "10:00", "UTC time shown in the family's own time");
  await page.click("#rvadd");
  await page.waitForSelector("#rvadd", { state: "detached" });
  await page.click("#nextwk"); // 4 Nov falls in the week of 2 Nov
  assert.match(await text(page, "#status"), /Vidya is busy/);
  await page.context().close();
});

test("names with HTML in them are shown as text, never run", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page, "<img src=x onerror=__p=1>", "<b>Bold</b>", "<script>__p=2</script>"); // names are cut at 30 characters
  await quickAdd(page, "Check <b>this</b> Friday 4pm", "school");
  await page.waitForTimeout(300);
  assert.strictEqual(await page.evaluate(() => window.__p), undefined);
  assert.match(await text(page, "#top"), /<img src=x onerror=__p=1>/);
  assert.match(await text(page, "#status"), /Check <b>this<\/b>/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("copy for WhatsApp, remove with confirmation, replace school schedule, delete the calendar", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  const id = await createCalendar(page);
  await quickAdd(page, "PTM Friday 4pm", "school");
  await quickAdd(page, "Trip Thursday", "p1");

  await page.click("#copyweek");
  await page.waitForFunction(() => document.querySelector("#toast").className === "on");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /School this week: who is going/);
  assert.match(copied, /PTM, Fri 30 Oct, 4pm: not decided yet \(Pawan or Vidya can go\)/);
  assert.ok(!/[\u2013\u2014]/.test(copied));

  await page.locator('[data-rmask]').first().click();
  assert.match(await text(page, "#status"), /Remove\?/);
  await page.click("[data-rmno]");
  assert.ok(!/Remove\?/.test(await text(page, "#status")), "No keeps the entry");
  assert.match(await text(page, "#status"), /Trip|PTM/);

  await page.click("#clearask"); await page.click("#clearyes");
  await page.waitForFunction(() => !/PTM/.test(document.querySelector("#status").innerText));
  assert.match(await text(page, "#status"), /Trip/, "work entries stay when the school schedule is replaced");

  await page.click("#delask"); await page.click("#delyes");
  await page.waitForSelector("#setup");
  const gone = await page.evaluate(i => fetch("/.netlify/functions/family-calendar?id=" + i).then(r => r.status), id);
  assert.strictEqual(gone, 404);
  await page.context().close();
});

test("a wrong link says so and offers a fresh start; the layout fits a phone", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await page.goto(`${BASE()}/calendar.html?id=zzzzzzzzzzzz`);
  await page.waitForSelector("#startnew");
  assert.match(await text(page, "#app"), /does not work/);
  const id = await createCalendar(page);
  await quickAdd(page, "Very long title to push the layout around and see if anything overflows on a small phone Friday 4pm", "school");
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.strictEqual(w[0], w[1], "no sideways scroll at 390px");
  const withId = await page.evaluate(() => localStorage.getItem("vaara_family_calendar_id"));
  assert.strictEqual(withId, id, "the calendar is remembered on this device");
  await page.context().close();
});

test("connect a calendar by link: busy time comes in, the link stays secret, a clash shows, disconnect cleans up, and the phone feed works", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const realNow = Date.now;
  Date.now = () => new Date("2026-10-28T10:00:00+05:30").getTime(); // the server's clock matches the page's frozen clock
  const SECRET = "private-SECRETSECRET1234";
  const link = "https://calendar.google.com/calendar/ical/pawan%40example.com/" + SECRET + "/basic.ics";
  fetchLib._setFetcherForTest(async () => ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:Salary review with Meera", "DTSTART:20261030T103000", "DTEND:20261030T113000", "END:VEVENT", "END:VCALENDAR"].join("\r\n"));
  try {
    const page = await newPage();
    const id = await createCalendar(page);
    assert.match(await text(page, "#sync"), /No calendar connected/);

    await page.click('[data-conn="p1"]');
    assert.strictEqual(await page.locator('#iwho [data-iwho="p1"]').getAttribute("aria-pressed"), "true", "Connect picks the right parent");
    await page.fill("#curl", "http://not-secure.example.com/a.ics");
    await page.click("#cgo");
    await page.waitForFunction(() => /https/.test(document.getElementById("cstat").textContent));
    assert.match(await text(page, "#cstat"), /https/, "a plain http link is refused with a reason");
    await page.fill("#curl", link);
    await page.click("#cgo");
    await page.waitForFunction(() => /Synced just now/.test(document.getElementById("sync").textContent));
    const syncText = await text(page, "#sync");
    assert.match(syncText, /calendar\.google\.com, titles hidden/);
    assert.match(syncText, /1 busy entry/);
    const html = await page.content();
    assert.ok(!html.includes(SECRET), "the secret part of the link never reaches the page");
    assert.ok(!/Salary/.test(html), "the private title never reaches the page");

    // the synced busy time is used by the clash check
    await quickAdd(page, "PTM Friday 10:45am", "school");
    assert.match(await text(page, "#status"), /Pawan: busy 10:30am/);

    // the phone feed: school dates in, nobody's busy time out
    const feedHref = await page.locator("#feedadd").getAttribute("href");
    assert.match(feedHref, /^webcal:\/\/localhost:\d+\/cal\/[a-z0-9]{12}\/[A-Za-z0-9_-]{24}\/vaara\.ics$/);
    const httpUrl = feedHref.replace(/^webcal:/, "http:");
    const feedRes = await page.request.get(httpUrl);
    assert.strictEqual(feedRes.status(), 200);
    const body = await feedRes.text();
    assert.match(body, /SUMMARY:PTM \(a parent needs to go\)/);
    assert.ok(!/Busy/.test(body), "busy time is not published");
    await page.click("#feedcopy");
    assert.strictEqual(await page.evaluate(() => navigator.clipboard.readText()), httpUrl.replace(/^http:/, "http:"));
    await page.click("#feednew");
    await page.waitForFunction(old => document.getElementById("feedadd").getAttribute("href") !== old, feedHref);
    assert.strictEqual((await page.request.get(httpUrl)).status(), 404, "the old phone link stops working");

    // sync now, then disconnect
    await page.click('[data-sync="p1"]').catch(() => {}); // within 30 seconds of connecting: refused politely, nothing breaks
    await page.click('[data-disc="p1"]');
    await page.waitForSelector('[data-conn="p1"]'); // Pawan's row is back to "Connect" (Vidya's always was)
    assert.match(await text(page, "#status"), /Pawan: free/, "its entries went with it");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll at 390px");
    assert.deepStrictEqual(page.__errors, []);
    await page.context().close();
  } finally {
    Date.now = realNow;
    fetchLib._setFetcherForTest(null);
  }
});
