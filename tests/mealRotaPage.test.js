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
// Pawan's owner key: the organiser box, the counts and the stats page only work with it (see isOwner in meal-rota.js).
const OWNER_KEY = "page-test-owner-key-0123456789";
process.env.ROTA_OWNER_KEY = OWNER_KEY;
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
  await p1.click("#meChips button:has-text(\'Anagha\')");
  await p1.waitForSelector("#meBadge");
  assert.match(await p1.locator(".row.mine").innerText(), /You/, "my own day is marked");
  // the first thing I see is my own day, with the swap button right there
  assert.match(await p1.locator("#yourDay").innerText(), /Fri 6 Nov/);
  assert.match(await p1.locator("#yourDay").innerText(), /Your family brings the meal/);

  // start a swap from the Your day card, pick Anika's day as the target
  await p1.locator("#yourDay button", { hasText: "Swap this day" }).click();
  // a list of the other families' days opens right there, no hunting on the calendar
  await p1.waitForSelector(".sheet .swaplist");
  assert.match(await p1.locator(".sheet h3").innerText(), /Can.t make Fri 6 Nov\?/);
  assert.strictEqual(await p1.locator(".sheet .swapopt", { hasText: "Anagha" }).count(), 0, "my own child is not offered");
  await p1.locator(".sheet .swapopt", { hasText: "Anika" }).first().click();   // the target day
  await p1.waitForSelector(".sheet h3:has-text('Swap with')", { timeout: 5000 });
  assert.match(await p1.locator(".sheet").innerText(), /Swap with/);
  await p1.locator(".sheet button", { hasText: "Ask " }).click();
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
  await p2.click("#meChips button:has-text(\'Anika\')");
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
  assert.match(text, /Half day\. Pick up at 11:30/, "the half-day row says what changes, in words");
  assert.match(text, /No school \u00B7 Deepavali/, "the holiday row says no school, in words");
  assert.match(await page.locator(".legend").innerText(), /No school/, "there is a legend");
  assert.ok(await page.locator("#tapHint").isVisible(), "a line tells parents to tap a date");
  assert.match(await page.locator("#tapHint").innerText(), /Tap any date/);
  assert.ok(await page.locator(".row.has .chev").count() >= 2, "every tappable row has an arrow");
  // Coming up: the next school events (stand-ups are left to their own card); their buttons live in the day detail, tapped open once
  // (1 Dec 2026) the near ones sit in Coming up for you at the top; More dates does not repeat them
  const soon = await page.locator("#nfyCard").innerText();
  assert.match(soon, /Coming up for you/); assert.match(soon, /MON[\s\S]*Deepavali[\s\S]*No school/i, "the holiday shows its weekday and words");
  assert.match(soon, /FRI[\s\S]*Pick up at 11:30/i); assert.match(soon, /Half day/i); assert.ok(!/Stand up Meeting/.test(soon), "stand-ups are not in Coming up");
  assert.ok(!/Deepavali/.test(await page.locator("#comingUp").innerText()), "More dates does not repeat what is above");
  assert.strictEqual(await page.locator("#comingUp a", { hasText: /^Remind me$/ }).count(), 0, "the three buttons are not repeated on every Coming up card; they are in the day detail (checked below)");
  assert.strictEqual(await page.locator("#comingUp a", { hasText: "Send to someone at home" }).count(), 0);
  // tapping the holiday day opens its detail
  await page.locator(".row.has", { hasText: "Deepavali" }).first().click();
  await page.waitForSelector(".sheet");
  assert.match(await page.locator(".sheet").innerText(), /Deepavali/, "tapping the day opens its detail");
  assert.match(await page.locator(".sheet").innerText(), /No school/, "the sheet says no school in words");
  const holMsg = decodeURIComponent((await page.locator(".sheet a", { hasText: /^Remind me$/ }).getAttribute("href")).split("?text=")[1]);
  assert.match(holMsg, /^Reminder: Deepavali on Mon 9 Nov\. No school\. Brahmakamala class page: http/, "a holiday can be sent to someone at home too");
  await page.locator(".sheet .x").click();
  // a school event with a time to remember has Remind me and Send to someone at home
  await page.locator(".row.has", { hasText: "Pick up at 11:30" }).first().click();
  await page.waitForSelector(".sheet");
  assert.match(await page.locator(".sheet").innerText(), /Professional Development Day/, "the sheet names the event");
  assert.match(await page.locator(".sheet").innerText(), /Half day\. Pick up at 11:30/);
  const me = await page.locator(".sheet a", { hasText: /^Remind me$/ }).getAttribute("href");
  const partner = await page.locator(".sheet a", { hasText: "Send to someone at home" }).getAttribute("href");
  assert.match(me, /^https:\/\/wa\.me\/\?text=/); assert.match(partner, /^https:\/\/wa\.me\/\?text=/);
  assert.match(decodeURIComponent(me.split("?text=")[1]), /^Reminder: Professional Development Day on Fri 13 Nov\. Pick up at 11:30\. Brahmakamala class page: http/);
  assert.match(decodeURIComponent(partner.split("?text=")[1]), /^Please note: Professional Development Day on Fri 13 Nov\. Pick up at 11:30\./);
  assert.ok(!/[–—]/.test(decodeURIComponent(me) + decodeURIComponent(partner)), "no dashes");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a date the school may move is starred and says so; a holiday week is one Coming up row", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", school: "Brahmakamala",
      days: [{ date: "2026-11-06", child: "Anagha", weekday: "Fri", meals: 29 }],
      events: [
        { date: "2026-12-19", title: "Kriyothsava / Family Photo", type: "outing", tentative: true },
        { date: "2026-12-24", title: "Christmas Holidays", type: "holiday" },
        { date: "2026-12-25", title: "Christmas Holidays", type: "holiday" },
        { date: "2026-12-28", title: "Christmas Holidays", type: "holiday" },
      ] }),
  });
  const { id } = await res.json();
  const page = await openPage();
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#comingUp .mqx-row");
  const soon = await page.locator("#comingUp").innerText();
  assert.match(soon, /Kriyothsava \/ Family Photo\*/, "the star shows on the title");
  assert.match(soon, /Date may change\. The school will confirm\./);
  assert.match(soon, /Thu[\s\S]*Until Mon 28 Dec/i, "the holiday week is one row, shown as a range");
  assert.strictEqual(await page.locator("#comingUp .mqx-row").count(), 2);
  await page.locator(".row.has", { hasText: "Kriyothsava" }).first().click();
  await page.waitForSelector(".sheet");
  assert.match(await page.locator(".sheet .maychange").innerText(), /Date may change\. The school will confirm\./);
  const msg = decodeURIComponent((await page.locator(".sheet a", { hasText: /^Remind me$/ }).getAttribute("href")).split("?text=")[1]);
  assert.match(msg, /Kriyothsava \/ Family Photo on Sat 19 Dec\. Date may change\./);
  assert.ok(!/[\u2013\u2014]/.test(msg + soon), "no dashes");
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
  store["kvhgc967"] = { school: "Brahmakamala", proposals: [], events: [], createdAt: 1, seeded: require("../netlify/functions/_meal-seed.js").version,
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
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /\/parentplanner$/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
  delete store["kvhgc967"];
});

test("Plan my meal is its own callout: one tap gives three seasonal menus, pick one for quantities and a send-to-cook link", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const mk = async (days) => (await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "create", days }),
  })).json()).id;
  const id = await mk([{ date: "2026-11-06", child: "Anagha", meals: 29 }, { date: "2026-11-12", child: "Anika", meals: 29 }]);
  const page = await openPage();
  let mealCalls = 0; page.on("request", r => { if (/communal-meal/.test(r.url())) mealCalls++; });
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#meChips");
  // every visitor sees the callout, even before saying which child is theirs, using the class's usual count
  await page.waitForSelector("#planCard .hero");
  assert.match(await page.locator("#planCard .hero").innerText(), /cooking for the class/i);
  assert.match(await page.locator("#planCard .hero").innerText(), /29 children/);
  await page.click("#meChips button:has-text('Anagha')");
  await page.waitForSelector("#planCard .hero");
  assert.match(await page.locator("#meSaved").innerText(), /Saved on this phone/);
  assert.match(await page.locator("#planCard .hero").innerText(), /your meal day is in 5 days/i);
  assert.match(await page.locator("#planCard .hero").innerText(), /plan my meal/i);
  assert.match(await page.locator("#yourDay").innerText(), /in 5 days/i);
  assert.strictEqual(mealCalls, 0, "nothing is fetched until the callout is opened");
  assert.strictEqual(await page.locator("#yourDay .plan").count(), 0, "it is not buried inside the Your day card");
  // one tap: three menus, no form to fill in
  await page.click("#planGo");
  await page.waitForSelector("#planCard .mh-card", { timeout: 15000 });
  assert.strictEqual(await page.locator("#planCard .mh-kids").isVisible(), false, "the number box is hidden until you tap change");
  assert.strictEqual(await page.locator("#planCard .mh-card").count(), 3);
  assert.match(await page.locator("#planCard .mh-season").innerText(), /guava|pomegranate|orange/i, "in-season fruit for November");
  assert.ok(!/watermelon|muskmelon/i.test((await page.locator("#planCard .mh-card").allInnerTexts()).join(" ")), "no summer fruit in the menus in November"); // the "served lately" hint may name watermelon: it says what NOT to repeat
  assert.match(await page.locator("#planCard .mh-kidsline").innerText(), /Cooking for 29 children/);
  assert.match(await page.locator("#planCard .mh-card").first().innerText(), /Follows the school's rules/);
  assert.ok(!/Buy for/.test(await page.locator("#planCard .mh-card").first().innerText()), "quantities come after choosing");
  // it survives the page redrawing (starting and cancelling a swap redraws everything)
  await page.locator("#yourDay button", { hasText: "Swap this day" }).click();
  await page.locator(".sheet button", { hasText: "Not now" }).click();
  assert.strictEqual(await page.locator("#planCard .mh-card").count(), 3, "menus still there");
  // choose one: quantities for 29, send to the cook on WhatsApp
  await page.locator("#planCard .mh-card button:has-text('Choose this menu')").first().click();
  await page.waitForSelector("#planCard .mh-chosen");
  assert.match(await page.locator("#planCard .mh-chosen").innerText(), /Buy for 29 children/i);
  const gap = await page.evaluate(() => { const s = document.querySelector("#planCard .mh-chosen .mh-shop").getBoundingClientRect(), a = document.querySelector("#planCard .mh-chosen a").getBoundingClientRect(); return a.top - s.bottom; });
  assert.ok(gap >= 0, "the send button sits below the shopping list, not on top of it (gap " + gap + ")");
  const href = await page.locator("#planCard .mh-chosen a").getAttribute("href");
  assert.match(href, /^https:\/\/wa\.me\/\?text=/);
  const text = decodeURIComponent(href.split("?text=")[1]);
  assert.match(text, /Groceries for 29 children/);
  assert.ok(!/[\u2013\u2014]/.test(text), "no en or em dashes");
  await page.click("#planCard .mh-link:has-text('Pick a different menu')");
  assert.strictEqual(await page.locator("#planCard .mh-card").count(), 3);
  // already have a plan: reachable, and asks for a plan first
  await page.locator("#planCard .mh-check > summary").click();
  await page.click("#planCard button:has-text('Check against the rules')");
  assert.match(await page.locator("#planCard .err").last().innerText(), /Write your plan first/);
  // the callout is only for your own turn, and only when it is close
  await page.click("#planGo");
  assert.strictEqual(await page.locator("#planCard .herobody").evaluate(n => n.hidden), true, "closes again");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
  // no children count on the sheet: asks for it, and requires it
  const id2 = await mk([{ date: "2026-11-06", child: "Anagha" }]);
  const p2 = await openPage();
  await p2.goto(`${BASE()}/meal-rota.html?id=${id2}`);
  await p2.waitForSelector("#meChips"); await p2.click("#meChips button:has-text('Anagha')");
  await p2.click("#planGo");
  assert.match(await p2.locator("#planCard .err").first().innerText(), /how many children/i);
  await p2.context().close();
  // a turn more than 10 days away still shows the callout, just without the countdown
  const id3 = await mk([{ date: "2026-11-25", child: "Anagha", meals: 29 }]);
  const p3 = await openPage();
  await p3.goto(`${BASE()}/meal-rota.html?id=${id3}`);
  await p3.waitForSelector("#meChips"); await p3.click("#meChips button:has-text('Anagha')");
  await p3.waitForSelector("#yourDay .card, #yourDay .yours");
  assert.strictEqual(await p3.locator("#planCard .hero").count(), 1);
  assert.match(await p3.locator("#planCard .hero").innerText(), /cooking for the class/i);
  assert.ok(!/your meal day is/i.test(await p3.locator("#planCard .hero").innerText()), "no countdown when the turn is far away");
  await p3.context().close();
});

test("tapping a family's name shows its grocery list, with a button to send it to your own WhatsApp", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [
      { date: "2026-11-06", child: "Anagha", meals: 29, groceries: "beans - 1/4 kg, potato - 2 , paneer - 200gm" },
      { date: "2026-11-12", child: "Anika", meals: 29, groceries: "carrot - 2, Butter 100gms, ripe banana - 4" },
      { date: "2026-11-16", child: "Farah", meals: 29 } ] }),
  });
  const { id } = await res.json();
  const page = await openPage();
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector(".row.has");
  // anyone can tap a name to see what that family brings
  await row(page, "Anika's family").click();
  await page.waitForSelector(".sheet .groc");
  const items = await page.locator(".sheet .groc li").allInnerTexts();
  assert.deepStrictEqual(items, ["carrot - 2", "Butter 100gms", "ripe banana - 4"]);
  assert.match(await page.locator(".sheet .groc h4").innerText(), /Anika's family brings/);
  const href = await page.locator(".sheet .groc a.wa").getAttribute("href");
  assert.match(href, /^https:\/\/wa\.me\/\?text=/, "opens WhatsApp with the text ready, no number, so the parent picks themselves");
  const text = decodeURIComponent(href.split("?text=")[1]);
  assert.match(text, /Groceries for the communal meal on Thu 12 Nov \(29 meals\)/);
  assert.match(text, /- carrot - 2\n- Butter 100gms\n- ripe banana - 4/);
  assert.ok(!/[–—]/.test(text), "no en or em dashes");
  // last-minute shopping: BigBasket and Instamart only, opening in a new tab, no cart or affiliate parameters
  const stores = await page.locator(".sheet .groc .shop a").evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute("href"), a.target]));
  assert.deepStrictEqual(stores, [["BigBasket", "https://www.bigbasket.com/", "_blank"], ["Instamart", "https://www.swiggy.com/instamart", "_blank"]]);
  const sent = [];
  page.on("request", (rq) => { if (rq.method() === "POST" && /order_/.test(rq.postData() || "")) sent.push(JSON.parse(rq.postData()).name); });
  await page.evaluate(() => { document.querySelectorAll(".sheet .groc .shop a").forEach((a) => a.addEventListener("click", (e) => e.preventDefault())); });
  await page.locator(".sheet .groc .shop a", { hasText: "Instamart" }).click();
  await page.waitForTimeout(300);
  assert.deepStrictEqual(sent, ["order_instamart"], "the tap is counted by store");
  await page.locator(".sheet .x").click();
  // a family with no list shows no empty box
  await row(page, "Farah's family").click();
  await page.waitForSelector(".sheet");
  assert.strictEqual(await page.locator(".sheet .groc").count(), 0);
  await page.locator(".sheet .x").click();
  // my own list is on my Your day card
  await page.click("#meChips button:has-text(\'Anagha\')");
  await page.waitForSelector("#yourDay .groc");
  assert.match(await page.locator("#yourDay .groc h4").innerText(), /Bring by 8:45 with Anagha/);
  assert.match(decodeURIComponent(await page.locator("#yourDay a.sendwa").getAttribute("href")), /Groceries for the communal meal on Fri 6 Nov[\s\S]*- beans - 1\/4 kg/, "the big button sends the list");
  assert.ok(await page.evaluate(() => { const y = document.querySelector("#yourDay"); const send = y.querySelector(".sendwa"), sw = [...y.querySelectorAll("button")].find(b => /Swap this day/.test(b.textContent)); return !!(send.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING); }), "Send grocery list on WhatsApp comes before Swap this day");
  assert.ok(await page.evaluate(() => { const y = document.getElementById("yourDay"), n = document.getElementById("nextForYou"); return !!(y.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING); }), "Your day is the first card");
  assert.deepStrictEqual(await page.locator("#yourDay .groc li").allInnerTexts(), ["beans - 1/4 kg", "potato - 2", "paneer - 200gm"]);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("organiser update fills in grocery lists on an existing schedule without moving anyone's day", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }, { date: "2026-11-12", child: "Anika", meals: 29 }] }),
  });
  const { id } = await res.json();
  const page = await openPage();
  await page.route(/calendar-sheet/, r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ data: "UEsDBA==" }) }));
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#meChips");
  assert.strictEqual(await page.locator("#orgBox").isVisible(), false, "parents do not see the organiser box");
  await page.goto(`${BASE()}/meal-rota.html?id=${id}&organiser=1&owner=${OWNER_KEY}`);
  await page.waitForSelector("#orgBox");
  await page.click("#meChips button:has-text(\'Anagha\')");
  await page.fill("#orgSurl", "https://docs.google.com/spreadsheets/d/abc/edit");
  await page.click("#orgGo");
  await page.waitForFunction(() => /Updated/.test(document.querySelector("#orgMsg").innerText), null, { timeout: 15000 });
  await row(page, "Anika's family").click().catch(() => {});
  // Anagha's list (Beans, potato, paneer in the stubbed sheet) now shows on her Your day card
  await page.waitForSelector("#yourDay .groc");
  assert.deepStrictEqual(await page.locator("#yourDay .groc li").allInnerTexts(), ["Beans", "potato", "paneer"]);
  assert.match(await page.locator("#yourDay").innerText(), /Fri 6 Nov/, "still her day");
  await page.context().close();
});

test("screen-free missions are always on the page: Diwali sheets near the holiday, the everyday levels otherwise", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const mk = async (events) => (await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }], events }),
  })).json()).id;
  const near = await mk([{ date: "2026-11-09", title: "Deepavali", type: "holiday" }]);
  const far = await mk([{ date: "2026-12-24", title: "Christmas Holiday Begins", type: "holiday" }]);
  const page = await openPage();
  await page.goto(`${BASE()}/meal-rota.html?id=${near}`);
  await page.waitForSelector("#breakCard .brk");
  const hrefs = await page.locator("#breakCard a[download]").evaluateAll(a => a.map(x => x.getAttribute("href")));
  assert.deepStrictEqual(hrefs, ["/wonder/Diwali-Wonder-Missions-age-4.pdf", "/wonder/Diwali-Wonder-Missions-age-5.pdf", "/wonder/Diwali-Wonder-Missions-age-6.pdf"]);
  for (const h of hrefs) assert.ok(require("fs").existsSync(require("path").join(__dirname, "..", h)), h + " exists");
  assert.ok(!/[–—]/.test(await page.locator("#breakCard").innerText()));
  assert.strictEqual(await page.locator("#breakCard a:has-text('More missions')").getAttribute("href"), "/wonder.html", "near a break there is still a way to the full series");
  await page.goto(`${BASE()}/meal-rota.html?id=${far}`);
  await page.waitForSelector("#meChips");
  // away from a holiday the missions are still there, as the everyday Wonder Missions levels by age
  await page.waitForSelector("#breakCard .brk");
  const everyday = await page.locator("#breakCard a[download]").evaluateAll(a => a.map(x => x.getAttribute("href")));
  assert.deepStrictEqual(everyday, ["/wonder/Wonder-Missions-Level-1-age-4.pdf", "/wonder/Wonder-Missions-Level-2-age-5.pdf", "/wonder/Wonder-Missions-Level-3-age-6.pdf"]);
  for (const h of everyday) assert.ok(require("fs").existsSync(require("path").join(__dirname, "..", h)), h + " exists");
  assert.ok(!/diwali/i.test(await page.locator("#breakCard").innerText()), "no Diwali wording for other holidays");
  assert.strictEqual(await page.locator("#breakCard a:has-text('More missions')").count(), 0);
  await page.context().close();
});

test("a message-Pawan button is always on the page, and it names the child once picked", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = (await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }] }),
  })).json()).id;
  const page = await openPage();
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#meChips");
  const h1 = await page.locator("#fbBtn").getAttribute("href");
  assert.match(h1, /^https:\/\/wa\.me\/919886811216\?text=/);
  assert.ok(!/parent\)/.test(decodeURIComponent(h1)), "no child named before one is picked");
  await page.click("#meChips button:has-text('Anagha')");
  await page.waitForSelector("#planCard .hero");
  const text = decodeURIComponent((await page.locator("#fbBtn").getAttribute("href")).split("?text=")[1]);
  assert.match(text, /I am Anagha's parent/);
  assert.ok(!/[–—]/.test(text), "no en or em dashes");
  assert.match(await page.locator("#fbBox").innerText(), /Something not working/);
  // a quiet pointer to the weekly meal planner sits at the bottom as a plain link; the family calendar link is gone until the two merge
  const also = page.locator("#alsoBox a");
  assert.deepStrictEqual(await also.allInnerTexts(), ["Weekly meal planner"]);
  assert.deepStrictEqual(await also.evaluateAll(a => a.map(x => x.getAttribute("href"))), ["/"]);
  assert.ok(!/[–—]/.test(await page.locator("#alsoBox").innerText()), "no dashes");
  // a text-only callout for the paid 2027 calendar tool (not built yet, so it is not a link)
  assert.strictEqual((await page.locator("#paidBox").innerText()).replace(/\s+/g, " ").trim(), "Paid tool \u00b7 Create your own 2027 calendar!");
  assert.strictEqual(await page.locator("#paidBox a").count(), 0);
  assert.ok(!/[–—]/.test(await page.locator("#paidBox").innerText()), "no dashes");
  // a Feedback button is on screen at all times: top of page, scrolled to the bottom, and when the schedule will not load
  const fl = page.locator("#fbFloat");
  const onScreen = async () => fl.evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && getComputedStyle(e).position === "fixed" && r.height >= 44; });
  assert.strictEqual(await onScreen(), true, "visible at the top");
  assert.match(await fl.innerText(), /Feedback/i);
  assert.match(decodeURIComponent((await fl.getAttribute("href")).split("?text=")[1]), /Anagha's parent/);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  assert.strictEqual(await onScreen(), true, "still visible after scrolling to the bottom");
  const lastBottom = await page.evaluate(() => { const k = [...document.querySelectorAll(".wrap > *")].filter(e => e.offsetHeight).pop(); return k.getBoundingClientRect().bottom; });
  assert.ok(lastBottom <= (await fl.evaluate(e => e.getBoundingClientRect().top)) + 1, "the button never covers the last thing on the page");
  await page.context().close();
  const bad = await openPage();
  await bad.goto(`${BASE()}/meal-rota.html?id=zzzzzzzz`);
  await bad.waitForSelector("#err");
  assert.match(await bad.locator("#fbFloat").getAttribute("href"), /^https:\/\/wa\.me\/919886811216\?text=/, "feedback works on the error page too");
  await bad.context().close();
});

test("when something goes wrong, the error comes with a one-tap Tell Pawan link that already says what happened", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = (await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }] }),
  })).json()).id;
  // 1. Plan my meal fails
  const page = await openPage();
  await page.route(/communal-meal/, r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ error: "api_call_failed" }) }));
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#meChips"); await page.click("#meChips button:has-text('Anagha')");
  await page.click("#planGo");
  await page.waitForSelector("#planCard .err .errlink");
  const href = await page.locator("#planCard .err .errlink").getAttribute("href");
  const text = decodeURIComponent(href.split("?text=")[1]);
  assert.match(href, /^https:\/\/wa\.me\/919886811216\?text=/);
  assert.match(text, /I am Anagha's parent/);
  assert.match(text, /could not answer just now/i, "the message says what went wrong");
  assert.ok(!/[–—]/.test(text));
  // a plain "type something first" reminder is not a fault, so no link on it
  await page.locator("#planCard .mh-check > summary").click();
  await page.click("#planCard button:has-text('Check against the rules')");
  assert.strictEqual(await page.locator("#planCard .mh-check .err .errlink").count(), 0);
  await page.context().close();
  // 2. a link that is not valid
  const p2 = await openPage();
  await p2.goto(`${BASE()}/meal-rota.html?id=doesnotexist`);
  await p2.waitForSelector("#err .errlink");
  assert.match(await p2.locator("#err").innerText(), /not valid, or was removed/);
  assert.match(decodeURIComponent((await p2.locator("#err .errlink").getAttribute("href")).split("?text=")[1]), /not valid, or was removed/);
  await p2.context().close();
});

test("every other tap is recorded too, without child names, and never doubled with a counted one", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = (await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }] }),
  })).json()).id;
  const sent = [];
  const page = await openPage();
  page.on("request", r => { if (r.method() === "POST" && /meal-rota/.test(r.url())) { try { const b = JSON.parse(r.postData() || "{}"); if (b.action === "event") sent.push(b); } catch (e) {} } });
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#meChips");
  await page.click("#meChips button:has-text('Anagha')"); // already has its own counter
  await page.waitForSelector("#planCard .hero");
  await page.click("#shareBtn"); // had no counter at all
  await page.locator("#savePhone > summary").click();
  await page.waitForTimeout(300);
  const taps = sent.filter(b => b.name === "tap");
  assert.ok(taps.some(b => /shareBtn/.test(b.text)), "Copy link was recorded: " + JSON.stringify(taps));
  assert.ok(taps.some(b => /Save this to your phone/.test(b.text)), "the save-to-phone tip was recorded");
  assert.strictEqual(sent.filter(b => b.name === "picked_child").length, 1, "the counted tap is counted once");
  assert.ok(!taps.some(b => /picked|Anagha/i.test(b.text)), "the counted tap is not doubled as a generic tap");
  assert.ok(!/Anagha/.test(JSON.stringify(sent)), "no child name is sent");
  // the server turns them into readable lines
  const ev = await (await fetch(`${BASE()}/.netlify/functions/meal-rota?stats=1&hours=1`, { headers: { "x-owner-key": OWNER_KEY } })).json();
  assert.ok(ev.events.some(e => /tapped ".*shareBtn/.test(e.what)), "the timeline says what was tapped");
  await page.context().close();
});

test("the page counts visits anonymously (no names), skips the owner's device, and offers a save-to-phone tip", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = (await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }] }),
  })).json()).id;
  const sent = [];
  const page = await openPage();
  page.on("request", r => { if (r.method() === "POST" && /meal-rota/.test(r.url())) { try { const b = JSON.parse(r.postData() || "{}"); if (b.action === "event") sent.push(b); } catch (e) {} } });
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#meChips");
  assert.strictEqual(await page.locator("#savePhone").isVisible(), false, "tip waits until they have picked their child");
  await page.click("#meChips button:has-text('Anagha')");
  await page.waitForSelector("#planCard .hero");
  await page.click("#planGo");
  await page.waitForSelector("#planCard .mh-card");
  await page.locator("#planCard .mh-card button").first().click();
  await page.waitForSelector("#planCard .mh-chosen");
  await page.waitForTimeout(300);
  const names = sent.map(b => b.name);
  for (const n of ["open", "picked_child", "plan_open", "menus_shown", "menu_chosen"]) assert.ok(names.includes(n), n + " was counted");
  assert.ok(sent.every(b => b.device && b.device.length >= 10), "every ping carries the anonymous id");
  assert.ok(!/Anagha|kvhgc967/i.test(JSON.stringify(sent)) && !JSON.stringify(sent).includes(id), "no child name or rota id is sent");
  // the save-to-phone tip
  await page.locator("#savePhone > summary").click();
  const tip = await page.locator("#savePhone").innerText();
  assert.match(tip, /Add to Home Screen/); assert.match(tip, /Add to Home screen/);
  assert.match(await page.locator("#savePhone > summary").innerText(), /Save this to your phone/);
  await page.context().close();
  // the owner's device is left out
  const sent2 = [];
  const p2 = await openPage();
  p2.on("request", r => { if (r.method() === "POST" && /meal-rota/.test(r.url())) { try { if (JSON.parse(r.postData() || "{}").action === "event") sent2.push(1); } catch (e) {} } });
  await p2.goto(`${BASE()}/meal-rota.html?id=${id}&owner=1`);
  await p2.waitForSelector("#meChips"); await p2.click("#meChips button:has-text('Anagha')");
  await p2.waitForTimeout(300);
  assert.strictEqual(sent2.length, 0, "nothing counted on the owner's device");
  // the owner sees the counter on the page; the flag sticks without ?owner=1 on later visits
  assert.match(await p2.locator("#ownerBox").innerText(), /Owner view\. Your own opens and taps are not counted/);
  await p2.waitForFunction(() => !/Loading/.test(document.querySelector("#ownerOut").textContent));
  await p2.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await p2.waitForSelector("#meBadge", { state: "visible" }); await p2.waitForTimeout(300);
  assert.strictEqual(sent2.length, 0, "still not counted next visit");
  assert.strictEqual(await p2.locator("#ownerBox").count(), 1, "owner view stays on");
  // "Count me again" turns it off
  await p2.goto(`${BASE()}/meal-rota.html?id=${id}&owner=0`);
  await p2.waitForSelector("#meBadge", { state: "visible" });
  assert.strictEqual(await p2.locator("#ownerBox").count(), 0);
  await p2.context().close();
  // a parent never sees the owner view
  const p3 = await openPage();
  await p3.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await p3.waitForSelector("#meChips");
  assert.strictEqual(await p3.locator("#ownerBox").count(), 0);
  await p3.context().close();
});

test("the clean link /parentplanner serves the class schedule, and the old /rota/ links still work", () => {
  const toml = require("fs").readFileSync(require("path").join(__dirname, "..", "netlify.toml"), "utf8");
  assert.match(toml, /from = "\/parentplanner"\s+to = "\/meal-rota\.html"\s+status = 200/);
  assert.match(toml, /from = "\/rota\/:id"\s+to = "\/meal-rota\.html\?id=:id"\s+status = 200/);
  // the bare page opens the class schedule, so /parentplanner needs no id
  assert.match(require("fs").readFileSync(require("path").join(__dirname, "..", "meal-rota.html"), "utf8"), /var id = explicit \|\| \(qs\.has\("setup"\) \? "" : DEFAULT_ID\)/);
});


// Two school sheets are read: the stand-up file and the parent observation file. The fake spreadsheet reader
// hands back the observation tabs when the sheet it was given is the observation one (a longer fake payload).
async function stubSheets(page, standups, observation) {
  await page.route(/cdnjs.*xlsx/, r => r.fulfill({ contentType: "text/javascript", body:
    'var A=' + JSON.stringify(standups) + ',B=' + JSON.stringify(observation) + ';window.XLSX={read:function(b){var SH=(b.byteLength||b.length)>5?B:A;return{SheetNames:Object.keys(SH),Sheets:SH}},utils:{sheet_to_json:function(ws){return ws.rows}}};' }));
  await page.route(/calendar-sheet/, r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ data: /1BTW2SziIYJYfOeG9ffi/.test(r.request().postData() || "") ? "UEsDBAAA" : "UEsDBA==" }) }));
}
const OBS_SHEETS = { Sheet1: { rows: [
  ["Please enter the child's name and select any of the given time period of your interest."],
  ["Vaanya Liya Taarush", "Date (Tuesday)", "Name  (Enter your child's Name)", "Duration(select Full day / Half day)"],
  ["Vaanya Liya Taarush", "Nov 2026", "Nov 2026", "Nov 2026"],
  ["Vaanya Liya Taarush", "17th", "Liya", "Full Day( 9.00 am to 2.30 pm)"],
  ["Vaanya Liya Taarush", "", "Taarush", "Full Day( 9.00 am to 2.30 pm)"],
  ["Vaanya Liya Taarush", "24th", "Anagha", "Full Day( 9.00 am to 2.30 pm)"],
  ["Vaanya Liya Taarush", "", "", "Choose the time slot"],
  ["Please Note:"], ["The signup sheet closes on Nov 2nd, 2026"] ] } };

test("stand-ups and parent observation are read live from the school's sheet, with first names, open slots and a line for your own child", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = (await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }] }),
  })).json()).id;
  const SHEETS = {
    "Nov 2026": { rows: [["Date", "Time Slot", "Name"], ["Nov 16th", "2:45 PM to 2:55 PM", "avyan chintal "], ["Nov 16th", "3:00 PM to 3:10 PM", "Samvid"], ["Nov 16th", "3:15 PM to 3:25 PM", "Farah Susan Binu"],
      ["Nov 23 rd", "2:45 PM to 2:55 PM", "Vaanya "], ["Nov 23 rd", "3:00 PM to 3:10 PM", "Reha Patel"], ["Nov 23 rd", "3:15 PM to 3:25 PM"],
      ["Nov 30th", "2:45 PM to 2:55 PM", "Aryaveer D"], ["Nov 30th", "3:00 PM to 3:10 PM", "Anagha Ram"], ["Nov 30th", "3:15 PM to 3:25 PM"]] },
    "Parent Observation": { rows: [["Date", "Time Slot", "Name"], ["Nov 18th", "9:00 AM to 9:30 AM", "Liya Shah"], ["Nov 18th", "9:30 AM to 10:00 AM"]] },
  };
  const page = await openPage();
  const events = [];
  page.on("request", r => { if (r.method() === "POST" && /meal-rota/.test(r.url())) { try { const b = JSON.parse(r.postData() || "{}"); if (b.action === "event") events.push(b.name); } catch (e) {} } });
  await stubSheets(page, SHEETS, OBS_SHEETS);
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#standupCard .su");
  let card = await page.locator("#standupCard").innerText();
  assert.match(card, /Read from the school's sheet/);
  // no child picked: only the open slots, grouped by day, plus a nudge to pick your child
  assert.match(card, /Stand-up: open slots/);
  assert.match(card, /Mon 23 Nov\s+3:15 PM/); assert.match(card, /Mon 30 Nov\s+3:15 PM/);
  assert.match(card, /Parent observation: open slots/); assert.match(card, /Wed 18 Nov\s+9:30 AM/);
  assert.match(card, /Tue 24 Nov\s+Full or half day/, "the observation sheet's own layout is read: a blank name is an open slot");
  assert.match(card, /Pick your child above/);
  // every open slot carries the full set, no child pick needed: WhatsApp to me, WhatsApp to my partner, and a calendar alert
  const openRemind = await page.locator("#standupCard a", { hasText: /^Remind me$/ }).count();
  assert.ok(openRemind >= 3, "a Remind me on each open slot");
  assert.strictEqual(await page.locator("#standupCard a", { hasText: "Send to someone at home" }).count(), openRemind);
  assert.strictEqual(await page.locator("#standupCard a", { hasText: "Add to calendar" }).count(), openRemind, "and a calendar alert beside each");
  // Changed 30 Nov 2026 at Pawan's request: who signed up is in plain view (first names only), no tap needed
  assert.match(card, /Stand-up: signed up[\s\S]*Mon 16 Nov\s+Avyan 2:45 PM; Samvid 3:00 PM; Farah 3:15 PM/);
  assert.match(card, /Parent observation: signed up/);
  assert.strictEqual(await page.locator("#standupCard .mine").count(), 0, "no personal line before picking a child");
  const everyone = await page.locator("#standupCard .suall").textContent();
  assert.match(everyone, /Taarush/, "Taarush is on the observation sheet for 17 Nov"); assert.match(everyone, /Tue 17 Nov/);
  assert.match(everyone, /Avyan/); assert.match(everyone, /Farah/); assert.match(everyone, /Reha/, "a name a parent just typed shows up"); assert.match(everyone, /Liya/);
  assert.ok(!/Chintal|Binu|Susan|Patel|Shah|Ram\b/.test(await page.locator("#standupCard").textContent()), "first names only, no surnames");
  // a child who has signed up for a stand-up sees their slot and can send it to WhatsApp
  await page.click("#meChips button:has-text('Anagha')");
  await page.waitForSelector("#standupCard .mine");
  assert.match(await page.locator("#standupCard .mine").first().innerText(), /Your stand-up: Mon 30 Nov, 3:00 PM/);
  assert.ok(!/Stand-up: open slots/.test(await page.locator("#standupCard").innerText()), "signed up: no list of open slots for stand-ups");
  assert.match(await page.locator("#standupCard .mine").last().innerText(), /Your observation: Tue 24 Nov, Full day/, "and her observation day from the observation sheet");
  const meLink = page.locator("#standupCard a", { hasText: /^Remind me$/ }).first();
  const partnerLink = page.locator("#standupCard a", { hasText: "Send to someone at home" }).first();
  const href = await meLink.getAttribute("href");
  assert.match(href, /^https:\/\/wa\.me\/\?text=/, "no number, so you pick yourself or your partner");
  const msg = decodeURIComponent(href.split("?text=")[1]);
  assert.match(msg, /^Reminder: Anagha's stand-up on Mon 30 Nov, 3:00 PM to 3:10 PM/);
  assert.match(msg, /class page: http/); assert.ok(!/[–—]/.test(msg) && !/Ram\b/.test(msg));
  const pmsg = decodeURIComponent((await partnerLink.getAttribute("href")).split("?text=")[1]);
  assert.match(pmsg, /^Please note: Anagha's stand-up on Mon 30 Nov, 3:00 PM to 3:10 PM/);
  const omsg = decodeURIComponent((await page.locator("#standupCard a", { hasText: /^Remind me$/ }).last().getAttribute("href")).split("?text=")[1]);
  assert.match(omsg, /^Reminder: Anagha's parent observation on Tue 24 Nov, Full Day \(9\.00 am to 2\.30 pm\)/);
  await page.evaluate(() => document.querySelectorAll("#standupCard a").forEach(a => a.addEventListener("click", e => e.preventDefault())));
  await partnerLink.click(); await page.waitForTimeout(300);
  assert.ok(events.includes("standup_wa"), "the reminder tap is counted");
  // Add to calendar: Android and desktop get a pre-filled Google Calendar link (times are IST, so 3:00 PM is 09:30 UTC)
  const calLinks = page.locator("#standupCard a", { hasText: "Add to calendar" });
  assert.strictEqual(await calLinks.count(), 2, "one for the stand-up, one for the observation day");
  const gstand = new URL(await calLinks.first().getAttribute("href"));
  assert.strictEqual(gstand.origin + gstand.pathname, "https://calendar.google.com/calendar/render");
  assert.strictEqual(gstand.searchParams.get("dates"), "20261130T093000Z/20261130T094000Z");
  assert.match(gstand.searchParams.get("text"), /^Brahmakamala stand-up: 3:00 PM to 3:10 PM/);
  assert.match(gstand.searchParams.get("details"), /class page: http/);
  assert.strictEqual(new URL(await calLinks.last().getAttribute("href")).searchParams.get("dates"), "20261124/20261125", "a full-day observation is an all-day event");
  await calLinks.first().evaluate(a => a.addEventListener("click", e => e.preventDefault())); await calLinks.first().click(); await page.waitForTimeout(300);
  assert.ok(events.includes("calendar_add"), "the calendar tap is counted");
  // iPhone gets a calendar file with alarms instead
  await page.evaluate(() => Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1" }));
  await page.click("#meChange"); await page.click("#meChips button:has-text('Anagha')"); await page.waitForSelector("#standupCard .mine");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator("#standupCard a", { hasText: "Add to calendar" }).first().click()]);
  const ics = require("fs").readFileSync(await dl.path(), "utf8");
  assert.match(ics, /^BEGIN:VCALENDAR/); assert.match(ics, /DTSTART:20261130T093000Z/); assert.match(ics, /DTEND:20261130T094000Z/);
  assert.match(ics, /TRIGGER:-P1D/); assert.match(ics, /TRIGGER:-PT1H/); assert.match(ics, /SUMMARY:Brahmakamala stand-up: 3:00 PM to 3:10 PM/);
  assert.ok(!/[–—]/.test(ics), "no long dashes in what parents see");
  // Calendar alerts: three chips saved on this phone decide what the .ics puts in each event's VALARM blocks
  await page.click("#calAlertsBox > summary");
  const chipLabels = await page.locator("#calAlertsChips .cachip").allTextContents();
  assert.deepStrictEqual(chipLabels, ["The day before", "Morning of", "An hour before"]);
  const pressed = await page.locator("#calAlertsChips .cachip").evaluateAll((bs) => bs.map(b => b.getAttribute("aria-pressed")));
  assert.deepStrictEqual(pressed, ["true", "true", "true"], "all three on by default, matching the behaviour before this was tunable");
  assert.match(await page.locator("#calAlertsSummary").textContent(), /^The day before, morning of, an hour before$/);
  // Turn off "An hour before": the next .ics drops only that alarm
  await page.locator("#calAlertsChips .cachip", { hasText: "An hour before" }).click();
  assert.strictEqual(await page.locator("#calAlertsChips .cachip", { hasText: "An hour before" }).getAttribute("aria-pressed"), "false");
  assert.match(await page.locator("#calAlertsSummary").textContent(), /^The day before, morning of$/);
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.locator("#standupCard a", { hasText: "Add to calendar" }).first().click()]);
  const ics2 = require("fs").readFileSync(await dl2.path(), "utf8");
  assert.match(ics2, /TRIGGER:-P1D/);
  assert.ok(!/TRIGGER:-PT1H/.test(ics2), "an hour before was turned off, so that alarm is gone");
  // Turn off "The day before" too: no VALARM blocks at all on a timed event
  await page.locator("#calAlertsChips .cachip", { hasText: "The day before" }).click();
  const [dl3] = await Promise.all([page.waitForEvent("download"), page.locator("#standupCard a", { hasText: "Add to calendar" }).first().click()]);
  const ics3 = require("fs").readFileSync(await dl3.path(), "utf8");
  assert.ok(!/BEGIN:VALARM/.test(ics3), "no alerts picked, no VALARM");
  assert.match(await page.locator("#calAlertsSummary").textContent(), /^Morning of$/, "only morning of is still on");
  // All-day observation: "Morning of" maps to PT8H, 8 am on the day; the day-before and hour-before triggers do not apply
  const [dl4] = await Promise.all([page.waitForEvent("download"), page.locator("#standupCard a", { hasText: "Add to calendar" }).last().click()]);
  const ics4 = require("fs").readFileSync(await dl4.path(), "utf8");
  assert.match(ics4, /TRIGGER:PT8H/, "morning of is on, so an all-day event still carries its 8 am alarm");
  assert.ok(!/TRIGGER:-PT15H/.test(ics4), "the day before was turned off");
  assert.ok(!/TRIGGER:-P1D|TRIGGER:-PT1H/.test(ics4), "no timed-event triggers on an all-day event");
  // Saved across reload: the choices stay as this phone's preference
  await page.reload(); await page.waitForSelector("#standupCard .mine"); await page.click("#calAlertsBox > summary");
  const after = await page.locator("#calAlertsChips .cachip").evaluateAll((bs) => bs.map(b => b.getAttribute("aria-pressed")));
  assert.deepStrictEqual(after, ["false", "true", "false"], "the toggles survive a reload");
  const obsLink = page.locator("#standupCard a", { hasText: "Parent observation sheet" });
  assert.strictEqual(await obsLink.getAttribute("href"), "https://docs.google.com/spreadsheets/d/1BTW2SziIYJYfOeG9ffi_nnEVjAPLOzYfjv1jiGZPEfk/edit");
  const link = page.locator("#standupCard a", { hasText: "Stand-up sheet" });
  assert.strictEqual(await link.getAttribute("href"), "https://docs.google.com/spreadsheets/d/1fieZAnbftj16fnSbub442OnMwjvPCyWV5NaRzIAPYIU/edit");
  await link.click(); await page.waitForTimeout(300);
  assert.ok(events.includes("standup_sheet"), "the sign-up tap is counted");
  await page.context().close();

  // the school's sheet is private or down: the page still shows a labelled copy instead of nothing
  const p2 = await openPage();
  await p2.route(/calendar-sheet/, r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ error: "private" }) }));
  await p2.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await p2.waitForSelector("#standupCard .su");
  card = await p2.locator("#standupCard").innerText();
  assert.match(card, /A copy from 4 Nov/);
  assert.match(card, /Mon 23 Nov\s+3:00 PM, 3:15 PM/, "open slots still show from the copy");
  assert.match(await p2.locator("#standupCard .suall").textContent(), /Vaanya/);
  await p2.context().close();

  // the owner's device has one complete view with every name in full; a parent's device never does
  const p3 = await openPage();
  await stubSheets(p3, SHEETS, OBS_SHEETS);
  await p3.goto(`${BASE()}/meal-rota.html?id=${id}&owner=1`);
  await p3.waitForFunction(() => /Avyan Chintal/.test((document.querySelector("#ownerAll") || {}).textContent || ""));
  assert.strictEqual(await p3.locator("#ownerAll").evaluate(d => d.open), true, "open without a tap");
  const ownerText = await p3.locator("#ownerAll").innerText();
  assert.match(ownerText, /Everyone, all in one place/);
  assert.match(ownerText, /meal days \(1\)/i); assert.match(ownerText, /Fri 6 Nov\s+Anagha/, "the meal days with their families");
  for (const n of ["Avyan Chintal", "Farah Susan Binu", "Reha Patel", "Liya Shah", "Aryaveer D", "Anagha Ram"]) assert.ok(ownerText.includes(n), n + " shown in full");
  assert.match(ownerText, /parent observation/i); assert.match(ownerText, /Open/, "open slots are still marked");
  assert.ok(!/Chintal|Binu|Reha Patel/.test(await p3.locator("#standupCard").textContent()), "the parent-facing card still shows first names only");
  await p3.context().close();
});

test("privacy: the class planner is kept out of search engines and does not leak its address", () => {
  const fs = require("fs"), path = require("path");
  const html = fs.readFileSync(path.join(__dirname, "..", "meal-rota.html"), "utf8");
  assert.match(html, /<meta name="robots" content="noindex, nofollow, noarchive">/);
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
  for (const p of ["/parentplanner", "/rota/*", "/meal-rota.html", "/.netlify/functions/meal-rota"]) {
    const re = new RegExp('for = "' + p.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&") + '"\\s+\\[headers\\.values\\]\\s+X-Robots-Tag = "noindex, nofollow, noarchive"');
    assert.match(toml, re, p + " is marked noindex");
  }
  assert.ok(!fs.existsSync(path.join(__dirname, "..", "sitemap.xml")) || !/parentplanner|meal-rota|rota\//.test(fs.readFileSync(path.join(__dirname, "..", "sitemap.xml"), "utf8")), "never in a sitemap");
});

test("what WhatsApp shows when the link is pasted: neutral class-page title and description, never the old product wording", async () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "meal-rota.html"), "utf8");
  const meta = (attr, name) => (html.match(new RegExp('<meta ' + attr + '="' + name + '" content="([^"]*)"')) || [])[1];
  assert.strictEqual(meta("property", "og:title"), "Children's House class page", "neutral, because every class shares this page");
  assert.match(meta("property", "og:description"), /Holidays, stand-ups.*communal meal days/);
  assert.strictEqual(meta("name", "twitter:title"), "Children's House class page");
  assert.match(html, /<title>Brahmakamala class page<\/title>/);
  for (const v of [meta("property", "og:title"), meta("property", "og:description"), meta("name", "description")]) assert.ok(!/communal meal schedule|rota/i.test(v) && !/[–—]/.test(v), v);
  assert.match(html, /name="robots" content="noindex/, "still kept off search engines");
});

// Changed 30 Nov 2026 at Pawan's request: the school adds dates after its "closes on" note, so free slots still show
// with a way to sign up. The note only shows once no free slot is left (see the next test).
test("a free observation slot shows even after the sheet's closing note, with who signed up and a sign-up button", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = (await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }] }),
  })).json()).id;
  const STAND = { "Nov 2026": { rows: [["Date", "Time Slot", "Name"], ["Nov 23 rd", "2:45 PM to 2:55 PM", "Vaanya"], ["Nov 23 rd", "3:00 PM to 3:10 PM"]] } };
  const OBS = { Sheet1: { rows: [["", "Nov 2026"], ["", "17th", "Liya", "Full Day( 9.00 am to 2.30 pm)"], ["", "24th", "", "Choose the time slot"], ["The signup sheet closes on Oct 30th, 2026"]] } };
  const page = await openPage();
  await stubSheets(page, STAND, OBS);
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#standupCard .su");
  const card = await page.locator("#standupCard").innerText();
  assert.match(card, /Parent observation: open slots/);
  assert.match(card, /Tue 24 Nov\s+Full or half day/, "the free 24 Nov slot is offered");
  assert.match(card, /Parent observation: signed up[\s\S]*Tue 17 Nov\s+Liya, full day/, "who signed up is in plain view");
  assert.ok(await page.locator("#standupCard a", { hasText: "Sign up in the school's sheet" }).count() >= 1);
  assert.match(await page.locator("#standupCard a", { hasText: "Sign up in the school's sheet" }).last().getAttribute("href"), /1BTW2SziIYJYfOeG9ffi_nnEVjAPLOzYfjv1jiGZPEfk/);
  assert.match(card, /Stand-up: open slots/, "stand-ups are unaffected");
  await page.context().close();
});

test("when every observation slot is taken and the sheet has closed, the page says sign-ups closed", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const id = (await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }] }),
  })).json()).id;
  const STAND = { "Nov 2026": { rows: [["Date", "Time Slot", "Name"], ["Nov 23 rd", "2:45 PM to 2:55 PM", "Vaanya"]] } };
  const OBS = { Sheet1: { rows: [["", "Nov 2026"], ["", "17th", "Liya", "Full Day( 9.00 am to 2.30 pm)"], ["The signup sheet closes on Oct 30th, 2026"]] } };
  const page = await openPage();
  await stubSheets(page, STAND, OBS);
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#standupCard .su");
  const card = await page.locator("#standupCard").innerText();
  assert.match(card, /Parent observation: sign-ups closed on/);
  assert.match(card, /Liya, full day/, "who signed up still shows");
  await page.context().close();
});

test("opening a day's details is counted on its own: school events and meal days separately, never doubled", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", school: "Brahmakamala",
      days: [{ date: "2026-11-06", child: "Anagha", weekday: "Fri", meals: 29 }],
      events: [{ date: "2026-11-09", title: "Deepavali", type: "holiday" }] }),
  });
  const { id } = await res.json();
  const page = await openPage();
  const pings = [];
  page.on("request", r => { if (r.method() === "POST" && /meal-rota/.test(r.url())) { try { const b = JSON.parse(r.postData() || "{}"); if (b.action === "event") pings.push(b.name); } catch (e) {} } });
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#months");
  const h = await page.locator(".row.has").first().evaluate(n => n.getBoundingClientRect().height);
  assert.ok(h >= 60, "event rows are at least 60px tall, easy to hit with a thumb (got " + h + ")");
  await page.locator(".row.has", { hasText: "Deepavali" }).first().click();
  await page.waitForSelector(".sheet");
  await page.locator(".sheet .x").click();
  await page.locator(".row", { hasText: "Anagha" }).first().click();
  await page.waitForSelector(".sheet");
  await page.waitForTimeout(300);
  assert.strictEqual(pings.filter(n => n === "event_open").length, 1, "the school event tap is counted once: " + pings.join(","));
  assert.strictEqual(pings.filter(n => n === "day_open").length, 1, "the meal day tap is counted once: " + pings.join(","));
  assert.strictEqual(pings.filter(n => n === "tap").length, 1, "only the close button falls into 'something else': " + pings.join(","));
  await page.close();
});

test("a family with no upcoming meal day is told why and what happens next, not left at a dead end", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  // set up the schedule (it ends on 12 Nov)
  const p1 = await openPage();
  await p1.goto(BASE() + "/meal-rota.html?setup=1");
  await p1.waitForSelector("#setup");
  await p1.fill("#mychild", "Anagha");
  await p1.setInputFiles("#file", { name: "rota.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3]) });
  await p1.click("#create");
  await p1.waitForSelector("#months", { timeout: 15000 });
  const url = p1.url();

  // a parent opens it after the schedule has run out
  const p2 = await openPage();
  await p2.context().clock.setFixedTime(new Date("2026-11-20T10:00:00+05:30"));
  await p2.goto(url);
  await p2.waitForSelector("#meChips button");
  await p2.click("#meChips button:has-text('Anagha')");
  await p2.waitForSelector("#meBadge");
  const txt = await p2.locator("#yourDay").innerText();
  assert.match(txt, /no upcoming meal day on this schedule/);
  assert.match(txt, /The meal schedule ran to Thu 12 Nov/);
  assert.match(txt, /as soon as the school shares the next one/);
  assert.ok(!/[–—]/.test(txt), "no en or em dashes");
  assert.deepStrictEqual(p2.__errors, []);
  await p1.context().close();
  await p2.context().close();
});

test("planner layout: own day before the promos, two months shown and the rest behind a button, summer vacation as one row, Feedback pill off the name chips", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  const ev = (date, title, type) => ({ date, title, type, half: false });
  const vac = ["2027-04-12", "2027-04-13", "2027-04-14", "2027-04-15", "2027-04-16", "2027-04-19", "2027-04-20", "2027-04-21", "2027-04-22", "2027-04-23"].map(d => ev(d, "Summer Vacation", "holiday"));
  store["testcal01"] = { school: "Brahmakamala", proposals: [], createdAt: 1,
    days: [{ date: "2026-11-18", child: "Anagha", original: "Anagha", weekday: "Wed", meals: 29, swapped: false },
           { date: "2026-12-09", child: "Anika", original: "Anika", weekday: "Wed", meals: 29, swapped: false }],
    events: [ev("2026-12-11", "Community Service Day", "outing"), ev("2027-01-05", "PTM", "meeting"), ev("2027-03-10", "Class photo", "outing")].concat(vac) };
  const page = await openPage();
  await page.goto(BASE() + "/meal-rota.html?id=testcal01");
  await page.waitForSelector("#months .row.has");

  // first visit: picking the child comes first, the promos come after, and the Feedback pill is not on the chips
  const before = (a, b) => page.evaluate(([x, y]) => !!(document.querySelector(x).compareDocumentPosition(document.querySelector(y)) & Node.DOCUMENT_POSITION_FOLLOWING), [a, b]);
  assert.ok(await before("#meCard", "#kidsEvents"), "which child is yours comes before the PDF promo");
  assert.strictEqual(await page.locator("#fbFloat").isVisible(), false, "no floating Feedback pill while the name chips are showing");

  await page.click("#meChips button:has-text('Anagha')");
  await page.waitForSelector("#meBadge");
  assert.ok(await before("#yourDay", "#kidsEvents"), "your day comes before the PDF promo");
  assert.ok(await before("#yourDay", "#savePhone"), "your day comes before the save-to-phone tip");
  assert.strictEqual(await page.locator("#fbFloat").isVisible(), true, "the pill is back once a child is picked");

  // only this month and next are open; the rest is one tap away
  assert.strictEqual(await page.locator("#months > .month h2").count(), 2);
  assert.deepStrictEqual(await page.locator("#months > .month h2").allInnerTexts(), ["November 2026", "December 2026"]);
  assert.strictEqual(await page.locator(".restMonths").isVisible(), false);
  const btn = page.locator(".showrest");
  assert.match(await btn.innerText(), /Show all months \(to April 2027\)/);
  await btn.click();
  assert.strictEqual(await page.locator(".restMonths").isVisible(), true);
  assert.strictEqual(await btn.isVisible(), false);
  assert.deepStrictEqual(await page.locator(".restMonths .month h2").allInnerTexts(), ["January 2027", "March 2027", "April 2027"]);

  // ten days of the same no-school label are one row that says how many school days it covers
  const vacRows = page.locator(".restMonths .row.has", { hasText: "Summer Vacation" });
  assert.strictEqual(await vacRows.count(), 1);
  assert.match(await vacRows.innerText(), /Mon 12 Apr to Fri 23 Apr/);
  assert.match(await vacRows.innerText(), /10 school days/);
  await vacRows.click();
  await page.waitForSelector(".sheet");
  assert.match(await page.locator(".sheet").innerText(), /Summer Vacation/);
  await page.locator(".sheet .x").click();

  // the same label for just one or two days stays an ordinary row
  assert.strictEqual(await page.locator("#comingUp a", { hasText: /^Remind me$/ }).count(), 0, "Coming up does not repeat the three buttons");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
  delete store["testcal01"];
});

test("stats: a plain visit is counted; owner and preview visits are never counted, and preview hides the owner panel", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", school: "Brahmakamala", days: [{ date: "2026-11-06", child: "Anagha", weekday: "Fri", meals: 29 }], events: [] }),
  });
  const { id } = await res.json();
  const statPosts = (page) => { const sent = []; page.on("request", rq => { if (rq.method() === "POST" && /"action":"event"/.test(rq.postData() || "")) sent.push(JSON.parse(rq.postData())); }); return sent; };

  // 1. an ordinary parent: counted, with a device type, and no owner panel
  const parent = await openPage(); const parentSent = statPosts(parent);
  await parent.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await parent.waitForSelector("#months");
  await parent.waitForTimeout(400);
  assert.ok(parentSent.some(e => e.name === "open"), "a parent's visit is counted");
  assert.ok(parentSent.every(e => e.dtype === "desktop" || e.dtype === "mobile" || e.dtype === "tablet"), "and it carries a device type");
  assert.strictEqual(await parent.locator("#ownerBox").count(), 0, "parents never see the owner panel");
  await parent.context().close();

  // 2. the owner link: owner panel shows, nothing is counted
  const owner = await openPage(); const ownerSent = statPosts(owner);
  await owner.goto(`${BASE()}/meal-rota.html?id=${id}&owner=1`);
  await owner.waitForSelector("#ownerBox");
  await owner.waitForTimeout(400);
  assert.strictEqual(ownerSent.length, 0, "an owner visit is never counted");

  // 2b. preview on its own, in a browser with NO owner flag (a home laptop never flagged): parent view, not counted
  const solo = await openPage(); const soloSent = statPosts(solo);
  await solo.goto(`${BASE()}/meal-rota.html?id=${id}&preview=1`);
  await solo.waitForSelector("#months");
  await solo.waitForTimeout(400);
  assert.strictEqual(soloSent.length, 0, "preview alone, with no owner flag, is never counted");
  await solo.locator("#months .row.has").first().click().catch(() => {});
  await solo.waitForTimeout(300);
  assert.strictEqual(soloSent.length, 0, "and neither are the taps made while previewing");
  assert.strictEqual(await solo.locator("#ownerBox").count(), 0, "no owner panel");
  await solo.context().close();

  // 3. preview, in the same browser that is flagged as owner: parent view, still not counted
  await owner.goto(`${BASE()}/meal-rota.html?id=${id}&preview=1`);
  await owner.waitForSelector("#months");
  await owner.waitForTimeout(400);
  assert.strictEqual(await owner.locator("#ownerBox").count(), 0, "preview hides the owner panel, exactly as a parent sees it");
  assert.strictEqual(await owner.locator("#ownerAll").count(), 0, "and the full owner list");
  assert.strictEqual(ownerSent.length, 0, "a preview visit is never counted");
  // 4. a refresh without the parameter stays in preview for this tab
  await owner.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await owner.waitForSelector("#months");
  await owner.waitForTimeout(400);
  assert.strictEqual(await owner.locator("#ownerBox").count(), 0, "refreshing keeps the preview");
  assert.strictEqual(ownerSent.length, 0, "and it is still not counted");
  // 5. ?preview=0 ends it: the owner panel is back
  await owner.goto(`${BASE()}/meal-rota.html?id=${id}&preview=0`);
  await owner.waitForSelector("#ownerBox");
  assert.strictEqual(ownerSent.length, 0, "ending the preview does not start counting an owner");
  assert.deepStrictEqual(owner.__errors, []);
  await owner.context().close();
});

test("planner-stats page: shows today's devices split into phones and laptops, and the taps, with no device ids", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const post = (body) => fetch(`${BASE()}/.netlify/functions/meal-rota`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  await post({ action: "event", name: "open", device: "statspagephone1", dtype: "mobile" });
  await post({ action: "event", name: "open", device: "statspagelaptop2", dtype: "desktop" });
  await post({ action: "event", name: "calendar_add", device: "statspagephone1", dtype: "mobile" });
  const page = await openPage();
  await page.goto(`${BASE()}/planner-stats.html?key=${OWNER_KEY}`);
  await page.waitForFunction(() => /Checked/.test(document.getElementById("asof").textContent));
  const body = await page.locator("body").innerText();
  assert.match(body, /Today, devices that opened it/);
  assert.match(body, /\d+ phones?/, "phones are counted");
  assert.match(body, /\d+ laptops?/, "laptops are counted");
  assert.match(body, /Last 7 days/);
  assert.match(body, /Laptop \d+/, "taps name the device type");
  assert.match(body, /tapped Add to calendar/, "and what was tapped");
  assert.ok(!/statspage(phone|laptop)/.test(body), "no device id is shown");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
});

test("a dropped schedule request is retried: a parent on a patchy connection still gets the schedule", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", school: "Brahmakamala", days: [{ date: "2026-11-06", child: "Anagha", weekday: "Fri", meals: 29 }], events: [] }),
  });
  const { id } = await res.json();
  const page = await openPage();
  let attempts = 0, dropFirst = 2;
  await page.route(/meal-rota\?id=/, (route) => { attempts++; if (attempts <= dropFirst) return route.abort("connectionreset"); return route.continue(); });
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#months", { timeout: 15000 });
  assert.strictEqual(attempts, 3, "two dropped requests, then it got through");
  assert.strictEqual(await page.locator("#err").isVisible(), false, "the parent never sees an error");
  await page.context().close();
});

test("when every attempt drops, the parent gets a plain message and a Try again button that works once the connection is back", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const res = await fetch(`${BASE()}/.netlify/functions/meal-rota`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "create", school: "Brahmakamala", days: [{ date: "2026-11-06", child: "Anagha", weekday: "Fri", meals: 29 }], events: [] }),
  });
  const { id } = await res.json();
  const page = await openPage();
  let online = false;
  await page.route(/meal-rota\?id=/, (route) => online ? route.continue() : route.abort("connectionreset"));
  await page.goto(`${BASE()}/meal-rota.html?id=${id}`);
  await page.waitForSelector("#err .errbtn", { timeout: 15000 });
  const msg = await page.locator("#err").innerText();
  assert.match(msg, /Could not reach the server\. Check your connection\./);
  assert.strictEqual(await page.locator("#months").isVisible().catch(() => false), false, "no half-drawn schedule");
  online = true;
  await page.locator("#err .errbtn").click();
  await page.waitForSelector("#months", { timeout: 15000 });
  assert.strictEqual(await page.locator("#err").isVisible(), false, "after Try again the schedule loads and the error is gone");
  await page.context().close();
});

test("a page left open picks up schedule changes when the parent comes back to it, and offers the home screen once", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  store["testsync01"] = { school: "Brahmakamala", proposals: [], createdAt: 1,
    days: [{ date: "2026-12-09", child: "Anika", original: "Anika", weekday: "Wed", meals: 29, swapped: false }],
    events: [{ date: "2026-12-11", title: "Old title", type: "event", half: false }] };
  // a parent on an Android phone, not yet on the home screen
  const ctx = await browser.newContext({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36", viewport: { width: 390, height: 800 } });
  const page = await ctx.newPage();
  await page.route("**/.netlify/functions/meal-rota**", async (route) => {
    const req = route.request();
    if (req.method() === "GET" && /[?&]id=testsync01/.test(req.url())) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(Object.assign({ id: "testsync01" }, store["testsync01"])) });
    return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await page.clock.install({ time: new Date("2026-11-24T10:00:00+05:30") });
  await page.goto(BASE() + "/meal-rota.html?id=testsync01&owner=0");
  await page.waitForSelector("#sched", { state: "visible" });
  assert.match(await page.locator("#sched").innerText(), /Old title/);
  assert.strictEqual(await page.locator("#a2hsCard .card").count(), 1, "home screen nudge is shown on a phone browser");
  await page.click("#a2hsCard button:has-text('Not now')");
  assert.strictEqual(await page.locator("#a2hsCard .card").count(), 0, "dismissed");

  // the school changes the title while the page sits in the background
  store["testsync01"].events[0].title = "New title";
  const hide = (v) => page.evaluate((v) => { Object.defineProperty(document, "visibilityState", { value: v, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, v);
  await hide("hidden");
  await page.clock.fastForward(5 * 60 * 1000);
  await hide("visible");
  await page.waitForFunction(() => /New title/.test(document.getElementById("sched").innerText));

  // a reload brings no second nudge once dismissed
  await page.reload();
  await page.waitForSelector("#sched", { state: "visible" });
  assert.strictEqual(await page.locator("#a2hsCard .card").count(), 0, "does not nag after Not now");
  await ctx.close();
});

test("a child link opens straight to that child's days; an unknown name is ignored; the organiser gets one link per child", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  store["kvhgc967"] = { school: "Brahmakamala", proposals: [], events: [], createdAt: 1, seeded: require("../netlify/functions/_meal-seed.js").version,
    days: [{ date: "2026-11-06", child: "Anagha", original: "Anagha", weekday: "Fri", meals: 29, swapped: false },
           { date: "2026-11-12", child: "Anika", original: "Anika", weekday: "Thu", meals: 29, swapped: false },
           { date: "2026-11-13", child: "Ayaan Rao", original: "Ayaan Rao", weekday: "Fri", meals: 29, swapped: false }] };
  // 1. the link picks the child: no name chips, the badge names her, the address is cleaned, a reload keeps her
  let page = await openPage();
  await page.goto(BASE() + "/meal-rota.html?child=anika");
  await page.waitForSelector("#months .row.has");
  assert.strictEqual(await page.locator("#meCard").isVisible(), false, "no picker once the link has chosen");
  assert.match(await page.locator("#meName").innerText(), /Anika/);
  assert.doesNotMatch(page.url(), /child=/, "child= is removed from the address");
  await page.reload(); await page.waitForSelector("#months .row.has");
  assert.match(await page.locator("#meName").innerText(), /Anika/, "remembered after a reload");
  // opening the same link again does not double her
  await page.goto(BASE() + "/meal-rota.html?child=Anika"); await page.waitForSelector("#months .row.has");
  assert.strictEqual(await page.locator("#meName b").count(), 1);
  // a second link adds a second child (a parent with two children in the class)
  await page.goto(BASE() + "/meal-rota.html?child=Anagha"); await page.waitForSelector("#months .row.has");
  assert.strictEqual(await page.locator("#meName b").count(), 2);
  // removing one sticks, because child= is not re-applied from the address
  await page.locator("#meName button[aria-label='Remove Anagha']").click();
  await page.reload(); await page.waitForSelector("#months .row.has");
  assert.strictEqual(await page.locator("#meName b").count(), 1);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
  // 2. a name that is not in the class, or a name with a space, behaves: unknown shows the chips, spaced name works
  page = await openPage();
  await page.goto(BASE() + "/meal-rota.html?child=Nobody"); await page.waitForSelector("#meCard");
  assert.strictEqual(await page.locator("#meChips .chip2").count(), 3, "unknown name: parent just picks from the chips");
  await page.goto(BASE() + "/meal-rota.html?child=" + encodeURIComponent("Ayaan Rao")); await page.waitForSelector("#months .row.has");
  assert.match(await page.locator("#meName").innerText(), /Ayaan Rao/);
  await page.context().close();
  // 3. the organiser sees one ready link per child, with names encoded
  page = await openPage();
  await page.goto(BASE() + "/meal-rota.html?organiser=1&owner=1"); await page.waitForSelector("#orgLinks");
  const links = (await page.inputValue("#orgLinks")).split("\n");
  assert.deepStrictEqual(links.map(l => l.split(": ")[0]), ["Anagha", "Anika", "Ayaan Rao"]);
  assert.match(links[2], /\/meal-rota\.html\?child=Ayaan%20Rao$|\/parentplanner\?child=Ayaan%20Rao$/);
  await page.context().close();
  delete store["kvhgc967"];
});

test("a stored 'Regular working day' line is not drawn on the planner", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  const seedVersion = require("../netlify/functions/_school-events-seed.js").version;
  store["kvhgc967"] = { school: "Brahmakamala", proposals: [], createdAt: 1, seeded: require("../netlify/functions/_meal-seed.js").version, eventsSeeded: seedVersion,
    days: [{ date: "2026-11-12", child: "Anika", original: "Anika", weekday: "Thu", meals: 29, swapped: false }],
    events: [{ date: "2026-11-27", title: "Regular working day", type: "event", half: false }, { date: "2026-11-30", title: "Stand up Meeting", type: "event", half: false }] };
  const page = await openPage();
  await page.goto(BASE() + "/meal-rota.html"); await page.waitForSelector("#months .row.has");
  const body = await page.locator("body").innerText();
  assert.doesNotMatch(body, /Regular working day/);
  assert.match(body, /Stand up Meeting/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
  delete store["kvhgc967"];
});

test("a second class opens at /rota/<id> with its own name, its own days, and none of Brahmakamala's stand-ups", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  store["kvhgc967"] = { school: "Brahmakamala", proposals: [], events: [], createdAt: 1, seeded: require("../netlify/functions/_meal-seed.js").version, days: [{ date: "2026-11-06", child: "Anagha", original: "Anagha", weekday: "Fri", meals: 29, swapped: false }] };
  store["pj2026ab"] = { school: "Paarijatha", proposals: [], events: [], createdAt: 1, days: [{ date: "2026-11-12", child: "Pranit", original: "Pranit", weekday: "Thu", meals: 30, swapped: false }] };
  let page = await openPage();
  await page.goto(BASE() + "/rota/pj2026ab"); await page.waitForSelector("#months .row.has");
  assert.deepStrictEqual(await page.locator(".row .rname").allInnerTexts(), ["Pranit's family"], "Paarijatha's days, not Brahmakamala's");
  assert.strictEqual(await page.title(), "Paarijatha class page");
  assert.strictEqual(await page.locator("#standupCard").innerText(), "", "Brahmakamala stand-up slots are not shown to another class");
  await page.locator(".row.has", { hasText: "Pranit" }).first().click();
  const body = await page.locator("body").innerText();
  assert.doesNotMatch(body, /Brahmakamala/);
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
  // the default page still shows Brahmakamala's own days
  page = await openPage();
  await page.goto(BASE() + "/meal-rota.html"); await page.waitForSelector("#months .row.has");
  assert.deepStrictEqual(await page.locator(".row .rname").allInnerTexts(), ["Anagha's family"]);
  await page.context().close();
  delete store["kvhgc967"]; delete store["pj2026ab"];
});

test("/parentplanner offers the two classes once, then remembers; other ways in skip the choice", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  store["kvhgc967"] = { school: "Brahmakamala", proposals: [], events: [], createdAt: 1, seeded: require("../netlify/functions/_meal-seed.js").version, days: [{ date: "2026-11-06", child: "Anagha", original: "Anagha", weekday: "Fri", meals: 29, swapped: false }] };
  store["4y97jjqg"] = { school: "Paarijatha", proposals: [], events: [], createdAt: 1, days: [{ date: "2026-11-12", child: "Pranit", original: "Pranit", weekday: "Thu", meals: 30, swapped: false }] };
  // first visit: two boxes, each leading to its class
  let page = await openPage();
  await page.goto(BASE() + "/parentplanner");
  await page.waitForSelector("#chooser a.cls");
  assert.deepStrictEqual(await page.locator("#chooser a.cls").allInnerTexts(), ["Brahmakamala", "Paarijatha"]);
  assert.deepStrictEqual(await page.locator("#chooser a.cls").evaluateAll(a => a.map(x => x.getAttribute("href"))), ["/brahmakamala", "/paarijatha"]);
  assert.strictEqual(await page.locator("#sched").isVisible(), false);
  await page.context().close();
  // a phone that remembers Paarijatha opens it directly, with a way back to the boxes
  page = await openPage();
  await page.addInitScript(() => { try { localStorage.setItem("vaara_class", "4y97jjqg"); } catch (e) {} });
  await page.goto(BASE() + "/parentplanner"); await page.waitForSelector("#months .row.has");
  assert.deepStrictEqual(await page.locator(".row .rname").allInnerTexts(), ["Pranit's family"]);
  assert.strictEqual(await page.locator("#chooser").isVisible(), false);
  assert.strictEqual(await page.locator("#chooseLink").getAttribute("href"), "/brahmakamala", "Paarijatha page links straight to the other class");
  assert.match(await page.locator("#chooseLink").innerText(), /^Open Brahmakamala$/);
  assert.match(await page.locator("#chooser").innerText(), /Children in both classes\?/, "the first-time boxes say what to do");
  await page.goto(BASE() + "/parentplanner?choose=1"); await page.waitForSelector("#chooser a.cls");
  assert.strictEqual(await page.locator("#sched").isVisible(), false);
  await page.context().close();
  // an old Brahmakamala link with ?child= still goes straight to that class, never to the boxes
  page = await openPage();
  await page.goto(BASE() + "/parentplanner?child=Anagha"); await page.waitForSelector("#months .row.has");
  assert.strictEqual(await page.locator("#chooser").isVisible(), false);
  assert.deepStrictEqual(await page.locator(".row .rname").allInnerTexts(), ["Your family"], "Anagha is marked as yours");
  await page.context().close();
  // opening a class link remembers it
  page = await openPage();
  await page.goto(BASE() + "/rota/4y97jjqg"); await page.waitForSelector("#months .row.has");
  assert.strictEqual(await page.evaluate(() => localStorage.getItem("vaara_class")), "4y97jjqg");
  await page.context().close();
  const toml = require("fs").readFileSync(require("path").join(__dirname, "..", "netlify.toml"), "utf8");
  assert.match(toml, /from = "\/brahmakamala"\s+to = "\/meal-rota\.html\?id=kvhgc967"\s+status = 200/);
  assert.match(toml, /for = "\/brahmakamala"/);
  delete store["kvhgc967"]; delete store["4y97jjqg"];
});

test("the clean links /paarijatha and /brahmakamala open their own class, though the address carries no id", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  store["kvhgc967"] = { school: "Brahmakamala", proposals: [], events: [], createdAt: 1, seeded: require("../netlify/functions/_meal-seed.js").version, days: [{ date: "2026-11-06", child: "Anagha", original: "Anagha", weekday: "Fri", meals: 29, swapped: false }] };
  store["4y97jjqg"] = { school: "Parijatha", proposals: [], events: [], createdAt: 1, days: [{ date: "2026-11-12", child: "Pranit", original: "Pranit", weekday: "Thu", meals: 30, swapped: false }] };
  let page = await openPage();
  await page.goto(BASE() + "/paarijatha"); await page.waitForSelector("#months .row.has");
  assert.deepStrictEqual(await page.locator(".row .rname").allInnerTexts(), ["Pranit's family"], "Paarijatha's own days");
  assert.strictEqual(await page.locator("#schoolName").innerText(), "Paarijatha class page", "the school's spelling, whatever was typed at setup");
  await page.context().close();
  page = await openPage();
  await page.goto(BASE() + "/brahmakamala"); await page.waitForSelector("#months .row.has");
  assert.deepStrictEqual(await page.locator(".row .rname").allInnerTexts(), ["Anagha's family"]);
  await page.context().close();
  delete store["kvhgc967"]; delete store["4y97jjqg"];
});

test("turning on notifications: the prompt, the saved class, and the stats events for allowed and for blocked", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  store["4y97jjqg"] = { school: "Paarijatha", proposals: [], events: [], createdAt: 1, days: [{ date: "2026-11-12", child: "Pranit", original: "Pranit", weekday: "Thu", meals: 30, swapped: false }] };
  async function run(permission) {
    const page = await openPage();
    const seen = { events: [], eventText: {}, subscribed: 0, saved: null };
    await page.addInitScript((perm) => {
      window.__asked = 0;
      Notification.requestPermission = async () => { window.__asked++; return perm; };
      const sub = { endpoint: "https://push.example/abc", keys: { p256dh: "x", auth: "y" }, toJSON() { return { endpoint: this.endpoint, keys: this.keys }; } };
      Object.defineProperty(navigator.serviceWorker, "ready", { get: () => Promise.resolve({ pushManager: { subscribe: async () => sub, getSubscription: async () => null } }) });
    }, permission);
    await page.route(/push-subscribe/, r => { seen.subscribed++; r.fulfill({ contentType: "application/json", body: '{"ok":true}' }); });
    await page.route(/parent-reminder-save/, r => { try { seen.saved = JSON.parse(r.request().postData() || "{}"); } catch (e) {} r.fulfill({ contentType: "application/json", body: '{"ok":true}' }); });
    page.on("request", r => { if (r.method() === "POST" && /meal-rota/.test(r.url())) { try { const b = JSON.parse(r.postData() || "{}"); if (b.action === "event") { seen.events.push(b.name); seen.eventText[b.name] = b.text; } } catch (e) {} } });
    await page.goto(BASE() + "/paarijatha"); await page.waitForSelector("#notifyBtn");
    await page.click("#notifyBtn");
    await page.waitForTimeout(600);
    seen.asked = await page.evaluate(() => window.__asked);
    await page.context().close();
    return seen;
  }
  const denied = await run("denied");
  assert.strictEqual(denied.asked, 1, "the browser's permission prompt is requested once, from the tap");
  assert.ok(denied.events.includes("notify_denied_failed") && denied.eventText.notify_denied_failed === "denied");
  assert.ok(!denied.events.includes("notify_enabled"));
  assert.strictEqual(denied.subscribed, 0, "nothing is saved when blocked");
  const dismissed = await run("default");
  assert.strictEqual(dismissed.eventText.notify_denied_failed, "dismissed", "closing the prompt is told apart from blocking it");
  const granted = await run("granted");
  assert.strictEqual(granted.subscribed, 1);
  assert.ok(granted.events.includes("notify_enabled") && !granted.events.includes("notify_denied_failed"));
  assert.strictEqual(granted.saved.rotaId, "4y97jjqg", "reminders follow the class the page is showing, not the default class");
  delete store["4y97jjqg"];
});

test("after a swap, the day sheet offers a prefilled email to the school office, only on my own swapped day", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  store["swapmail1"] = { school: "Paarijatha", proposals: [], events: [], createdAt: 1, days: [
    { date: "2027-02-10", child: "Anagha", prev: "Anika", swapped: true, original: "Anika", weekday: "Wed", meals: 30 },
    { date: "2027-02-03", child: "Anika", prev: "Anagha", swapped: true, original: "Anagha", weekday: "Wed", meals: 30 },
    { date: "2027-02-17", child: "Rohan", original: "Rohan", weekday: "Wed", meals: 30 }] };
  const page = await openPage();
  const pings = []; page.on("request", r => { if (r.method() === "POST" && /meal-rota/.test(r.url())) { try { const b = JSON.parse(r.postData() || "{}"); if (b.action === "event") pings.push(b.name); } catch (e) {} } });
  await page.goto(BASE() + "/rota/swapmail1?child=Anagha"); await page.waitForSelector("#months .row.has");
  await page.locator(".row.mine").first().click(); await page.waitForSelector(".sheet");
  const link = page.locator(".sheet a", { hasText: "Tell the school" });
  assert.strictEqual(await link.count(), 1);
  const href = decodeURIComponent(await link.getAttribute("href"));
  assert.match(href, /^mailto:officebougainvillea@themontessorischool\.org\.in\?cc=kavyac@themontessorischool\.org\.in/);
  assert.match(href, /subject=Communal meal day swap: Paarijatha/);
  assert.match(href, /Anagha's family \(Paarijatha\) has swapped communal meal days with Anika's family/);
  assert.match(href, /bring the meal on Wed 10 Feb, and Anika's family will bring it on Wed 3 Feb/);
  assert.ok(!/[\u2013\u2014]/.test(href), "no en or em dashes");
  await link.evaluate(a => a.addEventListener("click", e => e.preventDefault()));
  await link.click(); await page.waitForTimeout(300);
  assert.ok(pings.includes("tell_school"), "the tap is counted");
  await page.locator(".sheet .x").click();
  await row(page, "Rohan").first().click(); await page.waitForSelector(".sheet");
  assert.strictEqual(await page.locator(".sheet a", { hasText: "Tell the school" }).count(), 0, "not shown on a day that was not swapped");
  await page.locator(".sheet .x").click();
  await row(page, "Anika").first().click(); await page.waitForSelector(".sheet");
  assert.strictEqual(await page.locator(".sheet a", { hasText: "Tell the school" }).count(), 0, "not shown on another family's day");
  delete store["swapmail1"];
});

test("what was served: the family adds it on the meal day itself, others only read it", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  store["menu1"] = { school: "Paarijatha", proposals: [], events: [], createdAt: 1, days: [
    { date: "2026-11-01", child: "Meera", original: "Meera", weekday: "Sun", meals: 30 },
    { date: "2026-11-02", child: "Diya", original: "Diya", weekday: "Mon", meals: 30, menu: "Idli\nSambar" },
    { date: "2026-11-05", child: "Kabir", original: "Kabir", weekday: "Thu", meals: 30 } ] };
  let page = await openPage();
  await page.goto(BASE() + "/rota/menu1?child=Meera"); await page.waitForSelector("#months .row");
  await page.locator(".row.mine").first().click(); await page.waitForSelector(".sheet");
  await page.locator(".sheet textarea").fill("[26/11, 10:26] +91 99803 01471: Meal from Meera's\n- Idli\n- Sambar");
  await page.locator(".sheet button", { hasText: "Save menu" }).click();
  await page.waitForTimeout(500);
  assert.match(JSON.stringify(store["menu1"].days[0]), /Meal from Meera's\\n- Idli\\n- Sambar/);
  assert.ok(!/99803|\+91/.test(JSON.stringify(store["menu1"])), "no phone number stored");
  await page.context().close();
  page = await openPage();
  await page.goto(BASE() + "/rota/menu1?child=Diya"); await page.waitForSelector("#months .row");
  await page.locator(".row", { hasText: "Meera" }).first().click(); await page.waitForSelector(".sheet");
  assert.match(await page.locator(".sheet").innerText(), /What was served/);
  assert.match(await page.locator(".sheet").innerText(), /Sambar/);
  assert.strictEqual(await page.locator(".sheet textarea").count(), 0, "another family cannot edit it");
  assert.strictEqual(await page.locator(".sheet .groc button", { hasText: /^Edit$/ }).count(), 0, "no Edit button for another family");
  await page.locator(".sheet .x").click();
  await page.locator(".row", { hasText: "Kabir" }).first().click(); await page.waitForSelector(".sheet");
  assert.strictEqual(await page.locator(".sheet textarea").count(), 0, "no form on another family's empty day");
  delete store["menu1"];
});

test("Brahmakamala shows a 'Change in December communal meal dates' box at the top, with the family's own new date, and 'Got it' hides it", async (t) => {
  if (!browser) return t.skip("no Chromium available");
  const store = (stores["vaara-meal-rotas"] = stores["vaara-meal-rotas"] || {});
  store["kvhgc967"] = { school: "Brahmakamala", proposals: [], events: [], createdAt: 1, seeded: require("../netlify/functions/_meal-seed.js").version,
    days: [{ date: "2026-12-16", child: "Anagha", original: "Anagha", weekday: "Wed", meals: 32, swapped: false },
           { date: "2026-12-21", child: "Farah", original: "Farah", weekday: "Mon", meals: 32, swapped: false }] };
  // nobody chosen yet: the box is the first thing, with no personal date
  let page = await openPage();
  await page.goto(BASE() + "/meal-rota.html");
  await page.waitForSelector("#dateChangeNotice .datechange");
  const box = await page.locator("#dateChangeNotice").innerText();
  assert.match(box, /Change in December communal meal dates/);
  assert.match(box, /The school has updated the order\. Please check your date\./);
  assert.ok(!/Your date now/.test(box), "no personal date before a child is chosen");
  assert.ok(!/[–—]/.test(box), "no dashes");
  const top = await page.evaluate(() => { const n = document.getElementById("dateChangeNotice").getBoundingClientRect().top; const c = document.getElementById("meCard").getBoundingClientRect().top; return n < c; });
  assert.strictEqual(top, true, "above the 'find your day' card");
  await page.context().close();
  // a family that has picked its child sees its own new date
  page = await openPage();
  await page.goto(BASE() + "/meal-rota.html?child=Anagha");
  await page.waitForSelector("#dateChangeNotice .datechange");
  assert.match(await page.locator("#dateChangeNotice").innerText(), /Your date now: Anagha: Wed 16 Dec/);
  // "Got it" hides it and it stays hidden after a reload
  await page.click("#dateChangeNotice button");
  assert.strictEqual(await page.locator("#dateChangeNotice .datechange").count(), 0);
  await page.reload(); await page.waitForSelector("#months .row.has");
  assert.strictEqual(await page.locator("#dateChangeNotice .datechange").count(), 0, "stays hidden on this phone");
  assert.deepStrictEqual(page.__errors, []);
  await page.context().close();
  // another class's page does not show it
  const other = await (await fetch(`${BASE()}/.netlify/functions/meal-rota`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "create", days: [{ date: "2026-12-16", child: "Zoya", meals: 29 }] }) })).json();
  page = await openPage();
  await page.goto(`${BASE()}/meal-rota.html?id=${other.id}`);
  await page.waitForSelector("#months .row.has");
  assert.strictEqual(await page.locator("#dateChangeNotice .datechange").count(), 0);
  await page.context().close();
  delete store["kvhgc967"];
});
