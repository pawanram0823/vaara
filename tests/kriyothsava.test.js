// Kriyothsava (Sat 12 Dec 2026) on the parent planner. The event is over: its details, sign-ups, flyer and carpool came
// off the page on 12 Dec (see kriyothsavaGone.test.js for the browser check). What stays is the generic machinery for a
// future event, the hidden Netlify form that holds the sign-ups, and the tap names the stats page still reads.
// Checked from the page source so it runs without a browser.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const page = fs.readFileSync(path.join(ROOT, "meal-rota.html"), "utf8");
function detailsFromPage() {
  const start = page.indexOf("var EVENT_DETAILS = [");
  const end = page.indexOf("var PAID = ", start);
  assert.ok(start > 0 && end > start, "EVENT_DETAILS is in the page");
  const ctx = {};
  vm.runInNewContext(page.slice(start, end) + "; this.D = EVENT_DETAILS;", ctx);
  return ctx.D;
}

test("Kriyothsava is off the page: no event details, no carpool event, and the ended date is listed", () => {
  const d = detailsFromPage();
  assert.strictEqual(d.length, 0, "no event details left");
  assert.ok(!/key: "kriyo"|carpool: "kriyo-2026"|cpAsk:|Dapostar Workshop|Drum Circle \*/.test(page), "no Kriyothsava data left in the page");
  assert.match(page, /var ENDED_EVENTS = \[\{ date: "2026-12-12", match: \/kriyothsava\/i \}, \{ date: "2026-12-19", match: \/family\\s\*photo\/i \}\];/);
});

test("Kriyothsava taps are counted: page names map to names the server keeps", () => {
  const map = /var PING_NAME = (\{[^}]*\})/.exec(page)[1];
  ["kriyo_card", "kriyo_flow", "kriyo_flyer"].forEach(n => assert.match(map, new RegExp(n + ': "kriyothsava_')));
  const fn = fs.readFileSync(path.join(ROOT, "netlify/functions/meal-rota.js"), "utf8");
  const names = /const EVENT_NAMES = new Set\((\[[^\]]*\])\)/.exec(fn)[1];
  ["kriyothsava_card", "kriyothsava_flow", "kriyothsava_flyer"].forEach(n => { assert.ok(names.includes('"' + n + '"'), n + " accepted"); assert.ok(fn.includes('["' + n + '"'), n + " has a stats line"); });
});

test("meal planner reminder picker offers whole hours only", () => {
  const idx = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const sel = /<select id="rem-time"[\s\S]*?<\/select>/.exec(idx)[0];
  const vals = [...sel.matchAll(/value="([^"]+)"/g)].map(m => m[1]);
  assert.strictEqual(vals.length, 24);
  assert.ok(vals.every(v => /^([01]\d|2[0-3]):00$/.test(v)), vals.join(","));
  assert.ok(!/6:45/.test(idx), "no 6:45 example left");
  const cook = fs.readFileSync(path.join(ROOT, "js/cook.js"), "utf8");
  const ctx = { REM_DEFAULT_TIME: "07:00" };
  vm.runInNewContext(/function wholeHour[\s\S]*?\n}/.exec(cook)[0] + "; this.f = wholeHour;", ctx);
  assert.deepStrictEqual(["06:45", "07:00", "23:30", "", "x"].map(ctx.f), ["07:00", "07:00", "00:00", "07:00", "07:00"]);
});

test("See the whole day sits at the top of an opened row and of the carpool panel, as a clear button", () => {
  const row = /function renderNext\(\)[\s\S]*?\n  }\n/.exec(page)[0];
  const iDate = row.indexOf('el("div", "nfy-w")'), iDay = row.indexOf('"See the whole day"'), iDet = row.indexOf("eventDetailBox(it.det)");
  assert.ok(iDate > 0 && iDate < iDay && iDay < iDet, "button comes right after the date line, before the event details");
  const cp = /function openCarpool\([\s\S]*?\n  }\n/.exec(page)[0];
  assert.ok(cp.indexOf('"See the whole day"') < cp.indexOf("carpoolBox(x)"), "button comes before the carpool board");
  assert.match(page, /\n  \.nfy-day \{[^}]*border:1\.5px solid/, "styled as a button everywhere, not only inside a row");
});

test("after the kids events PDF is opened, reminders are offered under it, once a day and only while they are off", () => {
  const i = page.indexOf('document.querySelector(\'#kidsEvents a[href$=".pdf"]\')');
  assert.ok(i > 0, "the PDF link gets the offer");
  const block = page.slice(i, page.indexOf("// Render from stored state", i));
  assert.match(block, /getState\(\) === "on" \|\| localStorage\.getItem\("vaara_pdfask"\) === today\) return/);
  assert.match(block, /doSubscribe\(\)/, "the button turns reminders on, the same way as the card");
  assert.match(block, /Not now/);
  assert.ok(!/[–—]/.test(block), "no dashes");
});

test("workshop sign-up on the class page: every field it sends is declared in the hidden Netlify form, and no phone is asked", () => {
  const form = page.match(/<form name="kriyo-workshop" data-netlify="true"[^>]*hidden>([\s\S]*?)<\/form>/);
  assert.ok(form, "hidden Netlify form kriyo-workshop is in the page");
  const declared = new Set(Array.from(form[1].matchAll(/name="([^"]+)"/g), m => m[1]));
  const start = page.indexOf("function wsForm(x, w, done)"), end = page.indexOf("function eventInviteBox(x)");
  assert.ok(start > 0 && end > start);
  const src = page.slice(start, end);
  const sent = src.match(/var data = \{([^}]*)\}/)[1];
  const keys = Array.from(sent.matchAll(/(?:"([^"]+)"|(\w+)):/g), m => m[1] || m[2]);
  assert.ok(keys.length >= 7, keys.join(","));
  keys.forEach(k => assert.ok(declared.has(k), k + " is declared in the hidden form"));
  assert.ok(/"form-name": "kriyo-workshop"/.test(src));
  assert.ok(!/type = "tel"/.test(src) && !/field\("[^"]*(phone|mobile|whatsapp)/i.test(src), "no phone number field");
  // The rows use the form, not the school's sheet link, and the old link-out is gone from the rows.
  assert.ok(/v\.signups\.forEach\(function \(w\) \{ b\.appendChild\(wsRow\(x, w\)\); \}\);/.test(page));
  // Only the Drum Circle row links out (to the school's Google Form); Dapostar and Poi never link to the sheets.
  assert.deepStrictEqual(Array.from(page.matchAll(/link\("evd-ws-go", "[^"]*", (\w+(?:\.\w+)*)/g), m => m[1]), ["p.link"]);
});

test("workshop sign-up is counted: the page name maps to a name the server keeps, with a stats line", () => {
  const fn = fs.readFileSync(path.join(ROOT, "netlify/functions/meal-rota.js"), "utf8");
  assert.ok(/kriyo_workshop_vaara: "kriyothsava_workshop_vaara"/.test(page));
  assert.ok(/EVENT_NAMES = new Set\(\[[^\]]*"kriyothsava_workshop_vaara"/.test(fn), "the server keeps the sign-up ping");
  assert.ok(/\["kriyothsava_workshop_vaara", "signed up for a Kriyothsava workshop on the class page"\]/.test(fn));
});

test("Vaara sign-up says the name goes on the school's sheet, right at the sign-up buttons", () => {
  const box = page.slice(page.indexOf("function eventInviteBox"), page.indexOf("function eventDetailBox"));
  const note = box.indexOf("\" here and your name goes on the school's sheet.\""), rows = box.indexOf("v.signups.forEach");
  assert.ok(note > 0 && note < rows, "the note sits above the Dapostar and Poi rows");
  assert.ok(/"Sign up for " \+ ws\.join\(" or "\) \+ " here/.test(box) && /ws = v\.signups\.map/.test(box), "the note names only the workshops that go through Vaara");
});

test("one sign-up list: Drum Circle is a row like the others, its Sign up opens the school's form", () => {
  const box = page.slice(page.indexOf("function eventInviteBox"), page.indexOf("function eventDetailBox"));
  assert.ok(!/evd-paid/.test(box), "no separate paid card");
  const rows = box.indexOf("v.signups.forEach"), drum = box.indexOf('link("evd-ws-go", "Sign up", p.link');
  assert.ok(drum > rows, "Drum Circle comes after Dapostar and Poi, in time order");
  assert.ok(/el\("div", "evd-ws-fee", p\.fee \+ "\. " \+ p\.note\)/.test(box), "its row shows the fee and the school's payment note");
  assert.ok(/a\.evd-ws-go/.test(page), "the link looks like the other Sign up buttons");
});

test("main-page callout covers all of Kriyothsava: the day and sign-ups, plus the carpool", () => {
  const fn = page.slice(page.indexOf("function renderCpStrip"), page.indexOf("function cpPopShell"));
  assert.ok(/line\("Workshops"/.test(fn) && /line\("Carpool"/.test(fn), "a line each for workshops and carpool");
  assert.ok(/"Workshop sign-ups and timings"/.test(fn) && /openKriyo\(x\)/.test(fn), "a button opens the whole day with the sign-ups");
  assert.ok(/openCarpool\(x\)/.test(fn), "a button opens the carpool");
  const ok = page.slice(page.indexOf("function openKriyo"), page.indexOf("function renderCpStrip"));
  assert.ok(/eventDetailBox\(x, false\)/.test(ok), "the panel shows the day's details, sign-ups included");
  const fns = fs.readFileSync(path.join(ROOT, "netlify/functions/meal-rota.js"), "utf8");
  assert.ok(/kriyo_callout: "kriyothsava_callout_tap"/.test(page));
  assert.ok(/EVENT_NAMES = new Set\(\[[^\]]*"kriyothsava_callout_tap"/.test(fns) && /\["kriyothsava_callout_tap", /.test(fns), "the callout tap is counted");
});

test("the school's-sheet line is bold in the Kriyothsava box at the top of the page too", () => {
  const fn = page.slice(page.indexOf("function renderCpStrip"), page.indexOf("function cpPopShell"));
  assert.ok(/el\("b", "", "Sign up for " \+ ws\.join\(" or "\) \+ " here and your name goes on the school's sheet\."\)/.test(fn));
  assert.ok(/\.evd-inv-note b \{[^}]*font-size:15\.5px/.test(page), "the line is set large and bold");
});
