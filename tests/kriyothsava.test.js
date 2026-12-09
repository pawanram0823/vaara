// Kriyothsava (Sat 12 Dec 2026) on the parent planner: the event's time, venue, theme, flow and flyer.
// Checked from the page source so it runs without a browser; the browser tests cover the tapping.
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

test("Kriyothsava has its time, venue, theme and the school's flyer, hosted on the site", () => {
  const k = detailsFromPage().find(x => x.key === "kriyo");
  assert.ok(k);
  assert.strictEqual(k.date, "2026-12-12");
  assert.strictEqual(k.time, "9:00 AM to 4:15 PM");
  assert.strictEqual(k.venue, "The Sambhrama, Anjanapura");
  assert.strictEqual(k.theme, "Born to Move");
  assert.ok(k.match.test("Kriyothsava 2026 - Born to Move") && k.match.test("Kriyothsava 2026"));
  assert.ok(fs.existsSync(path.join(ROOT, k.flyer.replace(/^\//, ""))), "flyer file exists: " + k.flyer);
  assert.deepStrictEqual(Array.from(k.classes), ["kvhgc967", "4y97jjqg"]);
});

test("Kriyothsava flow: every slot in order, paid activities marked, no dashes", () => {
  const k = detailsFromPage().find(x => x.key === "kriyo");
  assert.deepStrictEqual(Array.from(k.flow, f => f[0]), ["9:00 to 9:10 AM", "9:15 to 9:45 AM", "9:45 to 10:00 AM", "10:00 to 11:45 AM", "12:00 to 12:40 PM", "12:45 to 2:15 PM", "2:25 to 3:25 PM", "3:30 to 4:15 PM"]);
  const all = [];
  k.flow.forEach(f => { all.push(f[1]); (f[2] || []).forEach(g => g[1].forEach(t => all.push(t))); });
  const paid = all.filter(t => / \*$/.test(t)).map(t => t.replace(/ \*$/, ""));
  assert.strictEqual(paid.length, 11, paid.join("; "));
  assert.ok(paid.includes("Drum Circle"));
  ["Little Chefs in Motion", "Guitar Basics by Adolescents", "Kalaripayattu Sadhana", "Yoga Sadhana"].forEach(t => assert.ok(!paid.includes(t), t + " is free"));
  assert.ok(!/[–—]/.test(JSON.stringify(k.flow)), "no en or em dashes");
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

test("Kriyothsava invite: the school's ask, the three workshops to sign up for, the school's sheet and a share to WhatsApp", () => {
  const k = detailsFromPage().find(x => x.key === "kriyo");
  const v = k.invite;
  assert.ok(v && v.say && v.rest && v.share);
  assert.deepStrictEqual(Array.from(v.signups, w => w[0]), ["Dapostar Workshop", "Poi Workshop"]);
  assert.deepStrictEqual(Array.from(v.signups, w => w[4]), [
    "https://docs.google.com/spreadsheets/d/1QsROfr6jzbf3Ey250A3avxeCoRiinn-1GkIPWSClbnY/edit?usp=sharing",
    "https://docs.google.com/spreadsheets/d/1AZKmBBg-uTZ2s203D-sxtNPCCOGYAxWVDAyB3j0bFzY/edit?usp=sharing"], "the school sheet's own sign-up links");
  assert.strictEqual(v.paid.name, "Drum Circle");
  assert.strictEqual(v.paid.badge, "Paid workshop \u00b7 Rs 275");
  assert.strictEqual(v.paid.link, "https://docs.google.com/forms/d/e/1FAIpQLSdaXisHoNy99wcTjO_S9Y70m0gPLZQ8nbiOS6lrO5ZQQuuN9w/viewform");
  assert.match(v.paid.note, /Pay after registering\. Collect coupons at the Registration Desk\./);
  assert.match(v.sheet, /^https:\/\/docs\.google\.com\/spreadsheets\/d\/1YjO7nrfiKhXNQtzaIMPMDDCbhgPXaxsZ79LUojTAk6I\//);
  assert.ok(!/[–—]/.test(JSON.stringify(v)), "no en or em dashes");
  assert.ok(!/\b\d{10}\b/.test(JSON.stringify(v)), "no phone numbers");
  assert.match(page, /if \(x\.invite && todayISO\(\) <= x\.date\) box\.appendChild\(eventInviteBox\(x\)\)/);
  const map = /var PING_NAME = (\{[^}]*\})/.exec(page)[1];
  const fn = fs.readFileSync(path.join(ROOT, "netlify/functions/meal-rota.js"), "utf8");
  [["kriyo_signups", "kriyothsava_signups"], ["kriyo_invite_share", "kriyothsava_invite_share"], ["kriyo_paid_signup", "kriyothsava_drum_signup"], ["kriyo_workshop_signup", "kriyothsava_workshop_signup"]].forEach(([p, s]) => {
    assert.match(map, new RegExp(p + ': "' + s + '"'));
    assert.ok(fn.includes('"' + s + '"') && fn.includes('["' + s + '"'), s + " is kept and has a stats line");
  });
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
