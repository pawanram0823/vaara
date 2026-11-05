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
const voiceFn = require("../netlify/functions/calendar-voice.js");
const xlateFn = require("../netlify/functions/calendar-translate.js");
const sarvamLib = require("../netlify/functions/_sarvam.js");
process.env.SARVAM_API_KEY = "test-key-not-real"; // the Sarvam network call itself is faked in each test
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
    if (p === "/.netlify/functions/calendar-voice") return lambda(voiceFn)(req, res);
    if (p === "/.netlify/functions/calendar-translate") return lambda(xlateFn)(req, res);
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
// On a phone only one of the three columns is open at a time. This opens the one a test needs.
async function openCol(page, id) {
  if (await page.locator(`#${id} .more`).isVisible()) return;
  await page.click(`#${id} [data-head]`);
  await page.waitForSelector(`#${id} .more`, { state: "visible" });
}
async function quickAdd(page, text, who) {
  await openCol(page, "write");
  await page.fill("#qtext", text);
  await page.click(`#qwho [data-who="${who}"]`);
  await page.click("#qgo");
  await page.waitForFunction(() => document.getElementById("qtext").value === "");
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
  await page.waitForFunction(() => /Vidya is going/.test(document.querySelector("#status").innerText));
  status = await text(page, "#status");
  assert.ok(!/Pawan is busy then/.test(status));

  // The partner opens the same link on another device and sees the same thing.
  const partner = await newPage();
  await partner.goto(`${BASE()}/calendar.html?id=${id}`);
  await partner.waitForSelector("#status .att");
  assert.match(await text(partner, "#status"), /PTM/);
  assert.match(await text(partner, "#status"), /Vidya is going/);
  assert.deepStrictEqual(page.__errors, []);
  assert.deepStrictEqual(partner.__errors, []);
  await page.context().close(); await partner.context().close();
});

test("the first screen shows three ways in, and the upload is open and obvious", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  assert.match(await text(page, "h1"), /Life is messy and we're all walking a tightrope/);
  assert.equal((await page.locator(".col").count()), 3);
  assert.deepStrictEqual(await page.locator(".col h2").allInnerTexts(), ["Upload", "Connect", "Write"]);
  assert.equal(await page.isVisible('label[for="sfile"]'), true, "no school dates yet, so Upload is the open one");
  assert.match(await text(page, "#up"), /Choose a file/);
  assert.equal(await page.isVisible("#showlink"), true);
  await page.context().close();
});

test("on a phone one column is open at a time, and tapping a heading opens it", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  assert.equal(await page.isVisible("#qtext"), false);
  await page.click("#write [data-head]");
  assert.equal(await page.isVisible("#qtext"), true);
  assert.equal(await page.isVisible('label[for="sfile"]'), false, "the other one closes");
  await page.context().close();
});

test("Write takes several lines at once and shows each one for checking before it is added", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await openCol(page, "write");
  await page.fill("#qtext", "Tue dentist 4pm\nWed PTM 10am");
  assert.equal(await page.locator(".pvrow").count(), 2);
  const pv = await text(page, "#wpv");
  assert.match(pv, /tue 3 nov/i); assert.match(pv, /dentist/); assert.match(pv, /wed 4 nov/i); assert.match(pv, /PTM/);
  assert.match(await text(page, "#qgo"), /Add 2 to my week/);
  await page.click("#qgo");
  assert.match(await text(page, "#adderr"), /Pick whose it is first/);
  assert.equal(await page.locator(".att").count(), 0, "nothing is added until whose it is is chosen");
  await page.click('#qwho [data-who="p2"]');
  await page.click("#qgo");
  await page.waitForFunction(() => document.getElementById("qtext").value === "");
  const status = await text(page, "#status");
  assert.match(status, /dentist/); assert.match(status, /PTM/); assert.match(status, /Vidya/);
  assert.equal(await page.locator("#wpv .pvrow").count(), 0, "the box is ready for the next ones");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a line with no day waits for one, and the other lines are not held up", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await openCol(page, "write");
  await page.fill("#qtext", "dentist Tue 4pm\nvet");
  assert.match(await text(page, "#wpv"), /No day found/);
  const box = await page.locator(".pvrow.need .n").boundingBox();
  assert.ok(box.width >= 80, "the words are not squeezed by the date box: " + box.width);
  assert.match(await text(page, "#qgo"), /Add 1 to my week/);
  await page.click('#qwho [data-who="p1"]');
  await page.click("#qgo");
  await page.waitForFunction(() => document.getElementById("qtext").value === "vet");
  assert.match(await text(page, "#status"), /dentist/);
  assert.match(await text(page, "#wpv"), /No day found/, "the waiting line stays");
  await page.fill(".wpick", "2026-11-12");
  assert.match(await text(page, "#qgo"), /Add 1 to my week/);
  await page.click("#qgo");
  await page.waitForFunction(() => document.getElementById("qtext").value === "");
  const status = await text(page, "#status");
  assert.match(status, /vet/); assert.match(status, /dentist/, "the earlier entry is still there");
  await page.context().close();
});

test("entries added on different days build up one list, nothing is replaced", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await quickAdd(page, "Tue dentist 4pm\nWed PTM 10am", "p1");
  assert.equal(await page.locator("#status .att").count(), 2);
  await quickAdd(page, "Fri vet 9am", "p1"); // thought of later in the week
  assert.equal(await page.locator("#status .att").count(), 3);
  const status = await text(page, "#status");
  ["dentist", "PTM", "vet"].forEach(w => assert.match(status, new RegExp(w)));
  // and it is all still there after a reload
  await page.reload();
  await page.waitForSelector("#status .att");
  assert.equal(await page.locator("#status .att").count(), 3);
  await page.context().close();
});

test("the cross removes a line, a leftover weekday is not kept in the title, and whose it is is remembered", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await openCol(page, "write");
  await page.fill("#qtext", "Thu 5 Nov Anagha swimming 5 to 6pm\nTue dentist 4pm");
  assert.equal(await page.locator(".pvrow").count(), 2);
  assert.match(await text(page, ".pvrow >> nth=0"), /^thu 5 nov\s+anagha swimming/i);
  await page.locator(".pvrow .x").nth(1).click();
  assert.equal(await page.locator(".pvrow").count(), 1);
  assert.equal(await page.inputValue("#qtext"), "Thu 5 Nov Anagha swimming 5 to 6pm");
  await page.click('#qwho [data-who="p2"]');
  await page.reload();
  await openCol(page, "write");
  assert.equal(await page.locator('#qwho [data-who="p2"]').getAttribute("aria-pressed"), "true", "remembered on this phone");
  await page.context().close();
});

test("the form is still there for entries with an end date and exact times", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await openCol(page, "write");
  await page.click('#qwho [data-who="school"]');
  await page.click("#showform");
  await page.fill("#mt", "Diwali break");
  await page.fill("#md", "2026-11-09"); await page.fill("#me", "2026-11-13");
  await page.click("#mgo");
  await page.waitForFunction(() => /Diwali break/.test(document.getElementById("status").innerText));
  assert.match(await text(page, "#status"), /until Fri 13 Nov/);
  await page.context().close();
});

test("a sentence with no date cannot be added until it has one", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await openCol(page, "write");
  await page.fill("#qtext", "something vague");
  assert.match(await text(page, "#wpv"), /No day found/);
  assert.equal(await page.isDisabled("#qgo"), true);
  await page.fill(".wpick", "2026-11-12");
  assert.equal(await page.isDisabled("#qgo"), false);
  await page.click('#qwho [data-who="school"]');
  await page.click("#qgo");
  await page.waitForFunction(() => document.getElementById("qtext").value === "");
  assert.match(await text(page, "#status"), /something vague/);
  await page.context().close();
});

test("school schedule: an upload goes straight onto the week grid, jumps to the right week, and can be undone", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  modelAnswer = { events: [
    { title: "PTM", date: "2026-11-05", start: "16:00", end: "17:00", needsParent: true },
    { title: "Diwali break", date: "2026-11-09", endDate: "2026-11-13", needsParent: false },
    { title: "Annual day", date: "2026-12-05", start: "10:00", needsParent: true },
  ], notes: "" };
  const page = await newPage();
  await createCalendar(page);
  await page.click("#showtext");
  await page.fill("#stext", "Nov 5 PTM 4pm to 5pm. Nov 9 to 13 Diwali break. Dec 5 Annual day 10am.");
  await page.click("#sgo");
  await page.waitForSelector("#undobar");
  assert.match(await text(page, "#undobar"), /Added 3 school dates/);
  assert.equal(await page.locator("#review .rv").count(), 0, "no check-first card any more");
  assert.equal((await text(page, "#wklabel")).trim(), "2 Nov to 8 Nov", "the grid jumped to the first week that has something");
  assert.match(await text(page, "#wkdays"), /PTM/);
  assert.match(await text(page, "#wkneed"), /1 thing needs someone/);
  await page.click("#wknext");
  assert.match(await text(page, "#wkdays"), /Diwali break/);
  assert.ok(!/Annual day/.test(await text(page, "#wkdays")));
  await page.click("#undo");
  await page.waitForFunction(() => !document.getElementById("undobar"));
  assert.ok(!/PTM|Diwali break|Annual day/.test(await text(page, "#status")), "undo took all three out");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("tap a box to change it: rename, move the day, say who goes, remove", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  modelAnswer = { events: [{ title: "PTM", date: "2026-11-05", start: "16:00", end: "17:00", needsParent: true }], notes: "" };
  const page = await newPage();
  await createCalendar(page);
  await page.click("#showtext"); await page.fill("#stext", "Nov 5 PTM"); await page.click("#sgo");
  await page.waitForSelector("#undobar");
  await page.locator('#wkdays [data-open]').first().click();
  await page.waitForSelector("#editbox");
  await page.click('#editbox [data-assign="p1"]');
  await page.waitForFunction(() => /Pawan goes/.test(document.getElementById("wkdays").innerText));
  assert.match(await text(page, "#wkneed"), /All sorted/);
  await page.locator('#wkdays [data-open]').first().click();
  await page.fill("#et", "PTM with class teacher");
  await page.fill("#ed", "2026-11-06");
  await page.click("#esave");
  await page.waitForFunction(() => /PTM with class teacher/.test(document.getElementById("wkdays").innerText));
  assert.match(await text(page, "#details"), /PTM with class teacher/, "the Details list shows the same change");
  assert.equal(await page.locator("#editbox").count(), 0, "the box closes after saving");
  await page.locator('#wkdays [data-open]').first().click();
  await page.click("#erm");
  assert.equal(await page.locator("#editbox").count(), 1, "asks first");
  await page.click("#ermyes");
  await page.waitForFunction(() => !/PTM with class teacher/.test(document.getElementById("status").innerText));
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a school thing can have both parents going, and it shows on the grid, the list and after a reload", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  modelAnswer = { events: [{ title: "Annual day", date: "2026-11-05", start: "10:00", end: "12:00", needsParent: true }], notes: "" };
  const page = await newPage();
  await createCalendar(page);
  await page.click("#showtext"); await page.fill("#stext", "Nov 5 Annual day"); await page.click("#sgo");
  await page.waitForSelector("#undobar");
  await page.locator('#wkdays [data-open]').first().click();
  assert.equal(await page.locator('#editbox [data-assign="both"]').count(), 1, "there is a Both go button");
  await page.click('#editbox [data-assign="both"]');
  await page.waitForFunction(() => /Both go/.test(document.getElementById("wkdays").innerText));
  assert.match(await text(page, "#wkneed"), /All sorted/);
  assert.match(await text(page, "#details"), /Both are going/);
  await page.reload();
  await page.waitForSelector("#wkdays");
  await page.click("#wknext").catch(() => {});
  const all = await text(page, "#status");
  assert.match(all, /Both go|Both are going/, "it was saved");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("real names are required to start, and a calendar still on Parent 1 and Parent 2 asks for them", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await page.goto(BASE() + "/calendar.html");
  await page.fill("#n1", "Pawan");
  await page.click("#mk");
  assert.match(await text(page, "#seterr"), /Type both names/, "one name is not enough");
  assert.ok(!/id=/.test(page.url()), "nothing was created");
  // a calendar made earlier with blank names
  await page.evaluate(async () => {
    const r = await fetch("/.netlify/functions/family-calendar", { method: "POST", body: JSON.stringify({ action: "create", names: {}, child: "" }) });
    const d = await r.json(); location.href = "/calendar.html?id=" + d.id;
  });
  await page.waitForSelector("#namesbar");
  assert.match(await text(page, "#wkgrid"), /Parent 1/);
  await page.fill("#nb1", "Pawan");
  await page.click("#nbsave");
  assert.match(await text(page, "#namesbar"), /Type both names/);
  await page.fill("#nb2", "Vidya");
  await page.click("#nbsave");
  await page.waitForFunction(() => !document.getElementById("namesbar"));
  assert.ok(!/Parent [12]/.test(await text(page, "#status")), "the grid uses the real names");
  assert.match(await text(page, "#top"), /Share with Vidya/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a name on the grid can be tapped to change the names", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await page.setViewportSize({ width: 1100, height: 800 });
  await createCalendar(page);
  await page.click('#wkgrid [data-rename]');
  await page.waitForSelector("#namesform");
  await page.fill("#e1", "Pawan R");
  await page.click("#namesform button[type=submit]");
  await page.waitForFunction(() => /Pawan R/.test(document.getElementById("wkgrid").innerText));
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("Write has a Both choice: the entry shows in both rows and blocks both parents", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await page.setViewportSize({ width: 1100, height: 800 });
  await createCalendar(page);
  await quickAdd(page, "Dinner at the Raos 10 Nov 7pm", "both");
  await page.waitForSelector("#wkgrid [data-open]");
  assert.equal(await page.locator("#wkgrid [data-open]").count(), 2, "one box in Pawan's row and one in Vidya's");
  assert.match(await text(page, "#details"), /Dinner at the Raos/);
  await page.locator("#wkgrid [data-open]").first().click();
  assert.equal(await page.locator('#ewho [data-ewho="both"].on').count(), 1, "it is marked Both when you open it");
  await page.click('#ewho [data-ewho="p2"]');
  await page.click("#esave");
  await page.waitForFunction(() => document.querySelectorAll("#wkgrid [data-open]").length === 1);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("voice: a voice note becomes lines in the Write box to check, and a recording does the same", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  voiceFn._resetLimitForTest();
  sarvamLib._setFetchForTest(async () => ({ ok: true, status: 200, json: async () => ({ transcript: "Dentist on Tuesday at 4 PM. Doctor on Wednesday 11 AM." }) }));
  const page = await newPage();
  await page.addInitScript(() => {
    // a pretend microphone, so the Speak button's own code runs
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    window.MediaRecorder = class { constructor() { this.state = "inactive"; this.mimeType = "audio/webm"; } start() { this.state = "recording"; } stop() { this.state = "inactive"; this.ondataavailable({ data: new Blob(["abc"], { type: "audio/webm" }) }); this.onstop(); } };
  });
  await createCalendar(page);
  await openCol(page, "write");
  await page.setInputFiles("#vfile", { name: "note.webm", mimeType: "audio/webm", buffer: Buffer.from("fake audio") });
  await page.waitForFunction(() => document.getElementById("qtext").value.length > 0);
  const lines = (await page.inputValue("#qtext")).split("\n");
  assert.equal(lines.length, 2, "each sentence is its own line");
  assert.match(lines[0], /Dentist/);
  assert.equal(await page.locator("#wpv .pvrow").count(), 2, "the Write box shows them for checking");
  assert.match(await text(page, "#vstat"), /Check it below/);
  await page.fill("#qtext", "");
  await page.click("#speak");
  assert.equal((await text(page, "#speak")).trim(), "Stop");
  await page.click("#speak");
  await page.waitForFunction(() => document.getElementById("qtext").value.length > 0);
  assert.equal((await text(page, "#speak")).trim(), "Speak");
  await page.click('#qwho [data-who="p2"]');
  await page.click("#qgo");
  await page.waitForFunction(() => document.getElementById("qtext").value === "");
  assert.match(await text(page, "#status"), /Dentist/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("voice: when it cannot hear or is not switched on, the page says so and typing still works", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  voiceFn._resetLimitForTest();
  sarvamLib._setFetchForTest(async () => ({ ok: true, status: 200, json: async () => ({ transcript: "" }) }));
  const page = await newPage();
  await createCalendar(page);
  await openCol(page, "write");
  await page.setInputFiles("#vfile", { name: "note.webm", mimeType: "audio/webm", buffer: Buffer.from("fake audio") });
  await page.waitForFunction(() => /did not hear/.test(document.getElementById("vstat").innerText));
  assert.equal(await page.inputValue("#qtext"), "");
  await page.fill("#qtext", "Tue dentist 4pm");
  assert.equal(await page.locator("#wpv .pvrow").count(), 1, "typing is unaffected");
  await page.context().close();
});

test("translate: the week can be sent in Hindi, Kannada, Tamil or Malayalam, with a WhatsApp button", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  xlateFn._resetLimitForTest();
  let sent = null;
  sarvamLib._setFetchForTest(async (url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ translated_text: "TRANSLATED WEEK" }) }; });
  const page = await newPage();
  await page.setViewportSize({ width: 1100, height: 800 });
  await createCalendar(page);
  await quickAdd(page, "Dentist 28 Oct 4pm", "p2");
  await quickAdd(page, "Dinner at the Raos 29 Oct 7pm", "both");
  assert.equal(await page.locator("#xl [data-xl]").count(), 4, "four languages");
  await page.click('#xl [data-xl="kn"]');
  await page.waitForSelector("#xlout");
  assert.equal(await page.inputValue("#xlout"), "TRANSLATED WEEK");
  assert.equal(sent.target_language_code, "kn-IN");
  assert.match(sent.input, /Dentist at 4pm, Vidya/);
  assert.match(sent.input, /Dinner at the Raos at 7pm, Pawan and Vidya/);
  assert.match(await page.getAttribute("#xlwa", "href"), /^https:\/\/wa\.me\/\?text=TRANSLATED%20WEEK/);
  await page.click("#xlcopy");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "TRANSLATED WEEK");
  await page.click("#wknext");
  assert.equal(await page.locator("#xlbox").count(), 0, "a new week clears it");
  await page.click('#xl [data-xl]');
  await page.waitForSelector("#xlbox");
  assert.match(await text(page, "#xlbox"), /Nothing is planned this week to send/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a typed entry for someone else's week takes you to that week, and moving it between parents works", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await quickAdd(page, "Dentist 10 Nov 4pm", "p2");
  assert.equal((await text(page, "#wklabel")).trim(), "9 Nov to 15 Nov");
  assert.match(await text(page, "#wkdays"), /Dentist/);
  await page.click("#wktoday");
  assert.equal((await text(page, "#wklabel")).trim(), "26 Oct to 1 Nov");
  assert.match(await text(page, "#wkempty"), /Next is .*10 Nov/);
  await page.click("#wkjump");
  await page.locator('#wkdays [data-open]').first().click();
  await page.click('#ewho [data-ewho="p1"]');
  await page.click("#esave");
  await page.waitForFunction(() => /Pawan/.test(document.querySelector("#wkdays .wkday:nth-child(2)").innerText));
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("desktop: one grid with a row for each person and a column for each day", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  modelAnswer = { events: [{ title: "Half day", date: "2026-11-13", start: "08:30", end: "11:30", needsParent: true }], notes: "" };
  const page = await newPage();
  await page.setViewportSize({ width: 1100, height: 800 });
  await createCalendar(page);
  await page.click("#showtext"); await page.fill("#stext", "13 Nov half day"); await page.click("#sgo");
  await page.waitForSelector("#undobar");
  assert.equal(await page.locator("#wkgrid").isVisible(), true);
  assert.equal(await page.locator("#wkdays").isVisible(), false, "the phone layout is hidden on a wide screen");
  assert.equal(await page.locator("#wkgrid .hd").count(), 8, "a blank corner plus seven days");
  const box = await page.locator("#wkgrid [data-open]").first().boundingBox();
  assert.ok(box && box.width > 60, "a box is wide enough to read, not squeezed");
  const ask = await page.locator("#wkgrid button.ev.need").count();
  assert.equal(ask, 1, "the school thing that needs a parent is dashed");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.context().close();
});

test("choosing a file reads it straight away", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  modelAnswer = { events: [{ title: "Sports day", date: "2026-11-20", needsParent: true }], notes: "" };
  const page = await newPage();
  await createCalendar(page);
  await page.setInputFiles("#sfile", { name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("20 Nov Sports day") });
  await page.waitForSelector("#undobar");
  assert.match(await text(page, "#wkdays"), /Sports day/, "it is on the grid without pressing anything else");
  await page.context().close();
});

test("a model failure is explained in plain words and nothing is added", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  parseFn._setCallerForTest(async () => ({ error: "timeout" }));
  t.after(() => { parseFn._setCallerForTest(async () => ({ text: JSON.stringify(modelAnswer) })); });
  const page = await newPage();
  await createCalendar(page);
  await page.click("#showtext");
  await page.fill("#stext", "Nov 5 PTM");
  await page.click("#sgo");
  await page.waitForFunction(() => /took too long/.test(document.querySelector("#sstat").innerText));
  assert.strictEqual(await page.locator("#rvadd").count(), 0);
  await page.context().close();
});

test("a calendar file adds one parent's busy time, with titles hidden by default", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await openCol(page, "conn");
  await page.click("#showics");
  await page.click('#iwho [data-iwho="p2"]');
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
  assert.match(await text(page, "#status"), /Vidya is busy/);
  await page.context().close();
});

test("pasting a Google Sheets link reads the sheet, skips months already over, and puts the entries on the grid", async (t) => {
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
  await page.click("#showlink");
  await page.fill("#surl", "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde/edit?gid=291461478#gid=291461478");
  await page.click("#sgo");
  await page.waitForSelector("#undobar");
  assert.match(await text(page, "#wkdays"), /Deepavali/);
  assert.match(asked, /^https:\/\/docs\.google\.com\/spreadsheets\/d\/1AbCdEf.*\/export\?format=xlsx$/, "the server fetched the export address");
  assert.ok(sawText.includes("Deepavali"), "this month onward is sent to the reader");
  assert.ok(!sawText.includes("OLDJUNEROW"), "a month that is already over is not sent");
  assert.match(await text(page, "#status"), /Deepavali/);
  await page.context().close();
});

test("a communal meal roster: only this child's days are kept, they are read in the browser, and the model never sees the sheet", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page); // the child is Anagha
  const rows = [
    ["November 2026", "", "Children House Communal Meal", "", ""],
    ["Date", "Name of the Child", "Contribution of Veggies/Fruits/Seeds etc", "Days", "No of Meals to be sent"],
    [2, "Farah", "Cucumber - 1", "Monday", 29],
    [3, "Anagha", "Carrots 1/4 kg, Beans 1/4 kg", "Tuesday", 29],
    [4, "Tarini", "Seeded Dates", "Wednesday", 29],
  ];
  await page.route(/cdnjs.*xlsx/, r => r.fulfill({ contentType: "text/javascript", body:
    'window.XLSX={read:function(){return{SheetNames:["November 2026"],Sheets:{"November 2026":{}}}},utils:{sheet_to_json:function(){return ' + JSON.stringify(rows) + '},sheet_to_csv:function(){return "x"}}};' }));
  sheetLib._setFetcherForTest(async () => Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from("x")]));
  let modelCalled = false;
  t.after(() => { parseFn._setCallerForTest(async () => ({ text: JSON.stringify(modelAnswer) })); });
  parseFn._setCallerForTest(async () => { modelCalled = true; return { text: '{"events":[],"notes":""}' }; });
  await page.click("#showlink");
  await page.fill("#surl", "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde/edit");
  await page.click("#sgo");
  await page.waitForSelector("#undobar");
  assert.match(await text(page, "#wkdays"), /Communal meal/);
  const all = await text(page, "body");
  assert.ok(!/Farah|Tarini/.test(all), "other children's names are not on the page");
  assert.strictEqual(modelCalled, false, "the roster is never sent to the model");
  await page.context().close();
});

test("communal meal day: the parent can write an 'I have got it' or a swap note for the parents group, nothing is sent", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  modelAnswer = { events: [{ title: "Communal meal", date: "2026-11-03", start: "08:45", end: "10:45", needsParent: true }], notes: "" };
  const page = await newPage();
  await createCalendar(page); // the child is Anagha
  await page.click("#showtext"); await page.fill("#stext", "Nov 3 Communal meal"); await page.click("#sgo");
  await page.waitForSelector("#undobar");
  await page.locator('#wkdays [data-open]').first().click();
  await page.waitForSelector("#editbox");
  await page.click('#editbox [data-mm="got"]');
  let msg = await page.inputValue("#mmtext");
  assert.match(msg, /Anagha's family has the communal meal on .*3 Nov.* covered/);
  assert.match(msg, /8:45/);
  await page.click('#editbox [data-mm="swap"]');
  await page.fill("#mmwhy", "travelling");
  await page.fill("#mmalt", "2026-11-10");
  msg = await page.inputValue("#mmtext");
  assert.match(msg, /can't do the communal meal on .*3 Nov.* \(travelling\)\. Could anyone swap with us\?/);
  assert.match(msg, /can take .*10 Nov.* instead/);
  assert.ok(!/school/i.test(msg), "the school is not part of this note");
  assert.ok(!/[\u2013\u2014]/.test(msg), "no en or em dashes");
  const href = await page.getAttribute("#mmwa", "href");
  assert.ok(href.startsWith("https://wa.me/?text="), "opens WhatsApp with the note and the parent picks the group");
  assert.strictEqual(decodeURIComponent(href.split("text=")[1]), msg);
  await page.click("#eclose");
  await page.locator('#wkdays [data-open]').first().click();
  assert.strictEqual(await page.locator("#mmtext").count(), 0, "closing the box clears the note");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("targeted swap: after reading the roster, the parent can ask one family to swap by date, and no other child's name is saved or sent", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page); // the child is Anagha
  const rows = [
    ["November 2026", "", "Children House Communal Meal", "", ""],
    ["Date", "Name of the Child", "Contribution", "Days", "No of Meals to be sent"],
    [2, "Farah", "Cucumber", "Monday", 29],
    [3, "Anagha", "Carrots", "Tuesday", 29],
    [4, "Tarini", "Seeded Dates", "Wednesday", 29],
    [5, "Ishaan", "Beans", "Thursday", 29],
  ];
  await page.route(/cdnjs.*xlsx/, r => r.fulfill({ contentType: "text/javascript", body:
    'window.XLSX={read:function(){return{SheetNames:["November 2026"],Sheets:{"November 2026":{}}}},utils:{sheet_to_json:function(){return ' + JSON.stringify(rows) + '},sheet_to_csv:function(){return "x"}}};' }));
  sheetLib._setFetcherForTest(async () => Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from("x")]));
  t.after(() => { parseFn._setCallerForTest(async () => ({ text: JSON.stringify(modelAnswer) })); });
  parseFn._setCallerForTest(async () => { throw new Error("model must not be called for a roster"); });
  await page.click("#showlink");
  await page.fill("#surl", "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde/edit");
  await page.click("#sgo");
  await page.waitForSelector("#undobar");
  // open Anagha's communal meal day (Tue 3 Nov) and start a swap
  await page.locator('#wkdays [data-open]').first().click();
  await page.waitForSelector("#editbox");
  await page.click('#editbox [data-mm="swap"]');
  await page.waitForSelector("#mmroster");
  // the picker offers only families AFTER my day: Tarini (4 Nov) and Ishaan (5 Nov), not Farah (2 Nov, already gone past my day)
  const picker = await text(page, "#mmroster");
  assert.ok(/Tarini/.test(picker) && /Ishaan/.test(picker), "the picker shows who is on each later day");
  assert.ok(!/Farah/.test(picker), "a family before my own day is not offered");
  await page.click('#mmroster [data-swapdate="2026-11-04"]');
  const msg = await page.inputValue("#mmtext");
  assert.match(msg, /Could whoever has .*4 Nov.* swap with us/, "the ask is by date");
  assert.ok(!/Tarini|Farah|Ishaan/.test(msg), "the outgoing message never names another child");
  assert.ok(!/[\u2013\u2014]/.test(msg), "no en or em dashes");
  // nothing other than my own child is saved: reload (re-fetches from the server) and the class is gone
  await page.click("#eclose");
  await page.reload();
  await page.waitForSelector("#status");
  const afterReload = await text(page, "body");
  assert.ok(/Communal meal/.test(afterReload), "my own meal day is still saved");
  assert.ok(!/Farah|Tarini|Ishaan/.test(afterReload), "other children never enter the saved, synced calendar");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a private sheet or a wrong link gets a plain message, not a failure", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  sheetLib._setFetcherForTest(async () => Buffer.from("<html>Sign in</html>"));
  await page.click("#showlink");
  await page.fill("#surl", "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde/edit");
  await page.click("#sgo");
  await page.waitForFunction(() => /Anyone with the link/.test(document.getElementById("sstat").innerText));
  assert.match(await text(page, "#sstat"), /could not open that sheet/i);
  await page.fill("#surl", "https://example.com/not-a-sheet");
  await page.click("#sgo");
  await page.waitForFunction(() => /does not look like a Google Sheets link/.test(document.getElementById("sstat").innerText));
  assert.equal(await page.isEnabled("#sgo"), true, "the button comes back so the parent can try again");
  assert.equal(page.__errors.length, 0, page.__errors.join("|"));
  await page.context().close();
});

test("names with HTML in them are shown as text, never run", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page, "<img src=x onerror=__p=1>", "<b>Bold</b>", "<script>__p=2</script>"); // names are cut at 30 characters
  await quickAdd(page, "Check <b>this</b> Friday 4pm", "school");
  await page.waitForTimeout(300);
  assert.strictEqual(await page.evaluate(() => window.__p), undefined);
  assert.match(await text(page, "#top"), /<b>Bold<\/b>/);
  assert.match(await page.locator("#qwho").innerText(), /<img src=x onerror=__p=1>/);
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

test("names can be changed from the bottom of the page", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await createCalendar(page);
  await page.click("#editnames");
  await page.fill("#e2", "Meera");
  await page.click("#namesform button[type=submit]");
  await page.waitForFunction(() => /Share with Meera/.test(document.getElementById("top").innerText));
  assert.match(await page.locator("#qwho").innerText(), /Meera/);
  await page.context().close();
});

test("a wrong link says so and offers a fresh start; the layout fits a phone", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const page = await newPage();
  await page.goto(`${BASE()}/calendar.html?id=zzzzzzzzzzzz`);
  await page.waitForSelector("#startnew");
  assert.match(await text(page, "#app"), /does not work/);
  const id = await createCalendar(page);
  await quickAdd(page, "Very long title to push the layout around and see if anything overflows on a small phone Friday 4pm\nanother-very-long-unbroken-word-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa Tue 4pm", "school");
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.strictEqual(w[0], w[1], "no sideways scroll at 390px");
  const withId = await page.evaluate(() => localStorage.getItem("vaara_family_calendar_id"));
  assert.strictEqual(withId, id, "the calendar is remembered on this device");
  await page.context().close();
});

test("desktop width shows all three columns side by side", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const ctx = await browser.newContext({ viewport: { width: 1060, height: 900 }, timezoneId: "Asia/Kolkata" });
  const page = await ctx.newPage();
  await page.route(/fonts\.googleapis|umami|cdnjs/, r => r.abort());
  await createCalendar(page);
  assert.equal(await page.isVisible("#qtext"), true);
  assert.equal(await page.isVisible('label[for="sfile"]'), true);
  assert.equal(await page.isVisible("#curl"), true);
  const tops = await page.$$eval(".col", els => els.map(e => Math.round(e.getBoundingClientRect().top)));
  assert.ok(tops.every(x => x === tops[0]), "side by side: " + tops);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await ctx.close();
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
    await openCol(page, "conn");
    assert.match(await text(page, "#sync"), /No calendar connected/);

    await page.click('#iwho [data-iwho="p1"]');
    assert.strictEqual(await page.locator('#iwho [data-iwho="p1"]').getAttribute("aria-pressed"), "true", "the right parent is picked");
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
    await page.click("#feedtoggle");
    const feedHref = await page.locator("#feedadd").getAttribute("href");
    assert.match(feedHref, /^webcal:\/\/localhost:\d+\/cal\/[a-z0-9]{12}\/[A-Za-z0-9_-]{24}\/vaara\.ics$/);
    const httpUrl = feedHref.replace(/^webcal:/, "http:");
    const feedRes = await page.request.get(httpUrl);
    assert.strictEqual(feedRes.status(), 200);
    const body = await feedRes.text();
    assert.match(body, /SUMMARY:PTM \(a parent needs to go\)/);
    assert.ok(!/Busy/.test(body), "busy time is not published");
    await page.click("#feedcopy");
    assert.strictEqual(await page.evaluate(() => navigator.clipboard.readText()), httpUrl);
    await page.click("#feednew");
    await page.waitForFunction(old => document.getElementById("feedadd").getAttribute("href") !== old, feedHref);
    assert.strictEqual((await page.request.get(httpUrl)).status(), 404, "the old phone link stops working");

    // busy time can be shown in the list, and is hidden by default
    assert.equal(await page.locator("#status .att").count(), 1, "only the PTM is listed, not the busy entry");
    await page.click("#showbusy");
    assert.equal(await page.locator("#status .att").count(), 2, "now the busy entry is listed too");
    assert.match(await text(page, "#status"), /Pawan is busy/);

    // sync now, then disconnect
    await openCol(page, "conn");
    await page.click('[data-sync="p1"]').catch(() => {}); // within 30 seconds of connecting: refused politely, nothing breaks
    await page.click('[data-disc="p1"]');
    await page.waitForFunction(() => /Pawan\s*No calendar connected/.test(document.getElementById("sync").textContent));
    assert.match(await text(page, "#status"), /Pawan: free/, "its entries went with it");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll at 390px");
    assert.deepStrictEqual(page.__errors, []);
    await page.context().close();
  } finally {
    Date.now = realNow;
    fetchLib._setFetcherForTest(null);
  }
});

test("the Home team: add the nanny and Ajja, mark the nanny off, and see who is free and who takes her", async (t) => {
  if (!browser) return t.skip("no browser");
  const page = await newPage();
  await createCalendar(page);
  await page.click("#addppl");
  await page.fill("#pn", "Nanny"); await page.click("#pnsave");
  await page.waitForFunction(() => document.querySelectorAll("#pplbox [data-person]").length === 1);
  await page.fill("#pn", "Ajja"); await page.click("#pnsave");
  await page.waitForFunction(() => document.querySelectorAll("#pplbox [data-person]").length === 2);
  await page.click("#pnclose");
  assert.ok(await page.locator("#pplbox").count() === 0);
  // the school thing, then both parents busy that day
  await quickAdd(page, "Fri dance class 4pm", "school");
  await page.waitForSelector("#wkdays button.ev.need");
  await quickAdd(page, "Fri office 9am to 6pm", "p1");
  await quickAdd(page, "Fri office 9am to 6pm", "p2");
  // nanny is unwell today: written in the Write box against her name (a dedicated Away flow is still being thought through)
  await openCol(page, "write");
  await page.fill("#qtext", "Fri unwell");
  await page.click('#qwho [data-who]:has-text("Nanny")');
  await page.click("#qgo");
  await page.waitForFunction(() => document.getElementById("qtext").value === "");
  await page.waitForFunction(() => /unwell/i.test(document.getElementById("wkdays").innerText));
  let banner = await page.locator("#wkneed").innerText();
  assert.match(banner, /1 thing needs someone/);
  assert.match(banner, /dance class \(free: Ajja\)/i, "only Ajja is free: both parents are busy and the nanny is off");
  assert.ok(!/Nanny/.test(banner.replace(/unwell/gi, "")), "the nanny is unavailable, so she is not offered");
  // pick Ajja
  await page.click("#wkdays button.ev.need");
  await page.click('#editbox .go button:has-text("Ajja goes")');
  await page.waitForFunction(() => /All sorted/.test((document.getElementById("wkneed") || {}).innerText || ""));
  assert.match(await page.locator("#wkdays").innerText(), /Ajja goes/);
  // a PTM is for a parent: helpers are never offered for it
  await quickAdd(page, "Fri PTM 10am", "school");
  await page.waitForFunction(() => /PTM/.test(document.getElementById("wkdays").innerText));
  await page.locator("#wkdays button.ev.need").first().click();
  const opts = await page.locator("#editbox .go button").allInnerTexts();
  assert.ok(opts.some(x => /Pawan goes/.test(x)) && !opts.some(x => /Ajja|Nanny/.test(x)), "no helper offered for a PTM: " + opts.join("|"));
  // archive the nanny: she leaves the Write choices
  await page.click("#eclose");
  await page.click("#addppl");
  await page.click('#pplbox [data-person]:has-text("Nanny")');
  await page.click("#pearch");
  await page.waitForFunction(() => !document.getElementById("personbox"));
  await openCol(page, "write");
  assert.equal(await page.locator('#qwho [data-who]:has-text("Nanny")').count(), 0);
  assert.equal(await page.locator('#qwho [data-who]:has-text("Ajja")').count(), 1);
  assert.deepEqual(page.__errors, []);
});

test("a weekly class: say once that it does not need someone, for every week and for later uploads", async (t) => {
  if (!browser) return t.skip("no browser");
  const page = await newPage();
  const id = await createCalendar(page);
  await page.evaluate((i) => fetch("/.netlify/functions/family-calendar", { method: "POST", body: JSON.stringify({ action: "addEvents", id: i, events: [
    { kind: "school", title: "Swimming", date: "2026-10-28", start: "17:00", needsParent: true },
    { kind: "school", title: "Swimming", date: "2026-11-04", start: "17:00", needsParent: true },
    { kind: "school", title: "Swimming", date: "2026-11-11", start: "17:00", needsParent: true }] }) }), id);
  await page.reload();
  await page.waitForSelector("#wkdays button.ev.need");
  await page.locator("#wkdays button.ev.need").first().click();
  assert.match(await page.locator("#eall").evaluate(n => n.parentElement.innerText), /Same for all 3 "Swimming" entries/);
  await page.uncheck("#en");
  await page.check("#eall");
  await page.click("#esave");
  await page.waitForFunction(() => !document.querySelector("#wkdays button.ev.need"));
  const doc = await page.evaluate((i) => fetch("/.netlify/functions/family-calendar?id=" + i).then(r => r.json()), id);
  assert.deepEqual(doc.events.map(e => e.needsParent), [false, false, false], "all three weeks changed, not only the one tapped");
  assert.deepEqual(page.__errors, []);
});

test("many helpers are fine: the grid shows four and names the rest", async (t) => {
  if (!browser) return t.skip("no browser");
  const page = await newPage();
  const id = await createCalendar(page);
  for (const n of ["Nanny", "Ajja", "Ajji", "Driver", "Meera next door", "Cousin Ravi"]) {
    await page.evaluate(([i, name]) => fetch("/.netlify/functions/family-calendar", { method: "POST", body: JSON.stringify({ action: "addPerson", id: i, name }) }), [id, n]);
  }
  await page.reload();
  await page.waitForSelector("#wkgrid", { state: "attached" });
  const labels = await page.locator("#wkgrid [data-person]").allInnerTexts();
  assert.deepEqual(labels, ["Nanny", "Ajja", "Ajji", "Driver"]);
  assert.match(await page.locator("#wkmore").innerText(), /Meera next door, Cousin Ravi/);
  assert.deepEqual(page.__errors, []);
});

test("usage counter: a calendar tap reaches the counter, and an owner phone sends nothing", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const a = await newPage();
  const id = await createCalendar(a);
  const beacons = [];
  a.on("request", r => { if (r.method() === "POST" && /functions\/usage/.test(r.url())) { try { beacons.push(JSON.parse(r.postData() || "{}")); } catch (e) {} } });
  await a.route(/functions\/usage/, r => r.fulfill({ contentType: "application/json", body: "{}" }));
  await a.goto(`${BASE()}/calendar.html?id=${id}`);
  await a.waitForSelector("#status");
  await a.waitForTimeout(400);
  assert.ok(beacons.some(b => b.name === "calendar_open" && b.device), "opening the calendar is counted, with an anonymous phone token");
  assert.ok(beacons.every(b => !/Pawan|Vidya|Anagha/.test(JSON.stringify(b))), "no names in what is sent");
  await a.context().close();

  const o = await newPage();
  const sent = [];
  o.on("request", r => { if (r.method() === "POST" && /functions\/usage/.test(r.url())) sent.push(r.url()); });
  await o.route(/functions\/usage/, r => r.fulfill({ contentType: "application/json", body: "{}" }));
  await o.goto(BASE() + "/calendar.html");
  await o.evaluate(() => localStorage.setItem("vaara_rota_owner", "1"));
  await o.goto(`${BASE()}/calendar.html?id=${id}`);
  await o.waitForSelector("#status");
  await o.waitForTimeout(400);
  assert.strictEqual(sent.length, 0, "an owner phone is never counted");
  await o.context().close();
});
