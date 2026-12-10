// Kriyothsava carpool: posts carry no numbers, a number is seen only after both parents tap Connect, only the phone
// that posted can change or remove its post, and everything is gone after the event. Blobs are an in-memory fake.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");
const fs = require("fs");
const path = require("path");

const fakeStores = {};
function fakeGetStore({ name }) {
  if (!fakeStores[name]) fakeStores[name] = {};
  const data = fakeStores[name];
  return {
    async get(key) { return data[key] !== undefined ? JSON.parse(JSON.stringify(data[key])) : null; },
    async setJSON(key, value) { data[key] = JSON.parse(JSON.stringify(value)); },
    async delete(key) { delete data[key]; },
  };
}
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "@netlify/blobs") return { getStore: fakeGetStore };
  return originalRequire.apply(this, arguments);
};
const cp = require("../netlify/functions/carpool.js");
Module.prototype.require = originalRequire;

let ipN = 0; const ip = () => ({ "x-nf-client-connection-ip": "10.9." + (++ipN >> 8 & 255) + "." + (ipN & 255) });
const EV = "kriyo-2026";
const post = b => cp.handler({ httpMethod: "POST", headers: ip(), body: JSON.stringify(Object.assign({ ev: EV }, b)) });
const get = (who) => cp.handler({ httpMethod: "GET", queryStringParameters: { ev: EV }, headers: who ? { "x-cp-id": who.id, "x-cp-tok": who.tok } : {} });
const J = r => JSON.parse(r.body);
const reset = () => { fakeStores["vaara-carpool"] = {}; };
const realNow = Date.now;
test.afterEach(() => { Date.now = realNow; });
const at = iso => { const t = Date.parse(iso); Date.now = () => t; };

async function giverAndNeeder() {
  reset(); at("2026-12-05T10:00:00+05:30");
  const g = J(await post({ action: "post", role: "give", name: "Ravi", area: "JP Nagar", seats: 3, trip: "both", phone: "98450 12345" }));
  const n = J(await post({ action: "post", role: "need", name: "Meera", area: "JP Nagar 6th Phase", seats: 2, trip: "there", phone: "+91 99000 11111" }));
  return { g, n };
}

test("posting: name, area, seats, way; nobody's number is in what anyone sees", async () => {
  const { g, n } = await giverAndNeeder();
  assert.ok(g.id && g.tok && n.id && n.tok);
  const pub = J(await get());
  assert.strictEqual(pub.entries.length, 2);
  assert.deepStrictEqual(pub.entries.map(e => e.name).sort(), ["Meera", "Ravi"]);
  assert.strictEqual(pub.me, null);
  const all = JSON.stringify([pub, J(await get(g)), J(await get(n))]);
  assert.ok(!/98450|9845012345|99000|9900011111/.test(all), "no numbers before a match");
  const stored = JSON.stringify(fakeStores["vaara-carpool"]);
  assert.ok(!stored.includes(g.tok) && !stored.includes(n.tok), "only hashes of the secrets are kept");
});

test("a number is shared only after both tap Connect, and only with each other", async () => {
  const { g, n } = await giverAndNeeder();
  const third = J(await post({ action: "post", role: "need", name: "Arun", area: "Banashankari", seats: 1, trip: "back", phone: "9123456789" }));
  let r = J(await post({ action: "connect", id: n.id, tok: n.tok, to: g.id }));
  assert.strictEqual(r.matched, false);
  assert.deepStrictEqual(r.links[g.id], { state: "asked" });
  assert.deepStrictEqual(J(await get(g)).links[n.id], { state: "asking" }, "the giver sees the ask, without a number");
  r = J(await post({ action: "connect", id: g.id, tok: g.tok, to: n.id }));
  assert.strictEqual(r.matched, true);
  assert.deepStrictEqual(r.links[n.id], { state: "matched", phone: "919900011111" });
  assert.deepStrictEqual(J(await get(n)).links[g.id], { state: "matched", phone: "919845012345" });
  assert.ok(!/98450|99000/.test(JSON.stringify(J(await get(third)))), "a third parent never sees them");
  assert.ok(!/98450|99000/.test(JSON.stringify(J(await get()))));
});

test("only the phone that posted can connect, change or remove; same-side connects are refused", async () => {
  const { g, n } = await giverAndNeeder();
  assert.strictEqual((await post({ action: "connect", id: n.id, tok: "wrong", to: g.id })).statusCode, 403);
  assert.strictEqual((await post({ action: "remove", id: g.id, tok: n.tok })).statusCode, 403);
  const g2 = J(await post({ action: "post", role: "give", name: "Sana", area: "Jayanagar", seats: 2, trip: "both", phone: "9000000001" }));
  assert.strictEqual((await post({ action: "connect", id: g.id, tok: g.tok, to: g2.id })).statusCode, 400);
  // edit keeps the same post
  const e = J(await post({ action: "post", id: g.id, tok: g.tok, role: "give", name: "Ravi", area: "JP Nagar", seats: 4, trip: "there", phone: "9845012345" }));
  assert.strictEqual(e.id, g.id);
  assert.strictEqual(J(await get()).entries.filter(x => x.name === "Ravi").length, 1);
  assert.strictEqual(J(await get(g)).me.seats, 4);
  // remove takes the post and its connects away
  await post({ action: "connect", id: n.id, tok: n.tok, to: g.id });
  assert.strictEqual((await post({ action: "remove", id: g.id, tok: g.tok })).statusCode, 200);
  const after = J(await get(n));
  assert.ok(!after.entries.some(x => x.id === g.id));
  assert.deepStrictEqual(after.links, {});
});

test("bad input is refused: missing fields, a wrong number, an unknown event", async () => {
  reset(); at("2026-12-05T10:00:00+05:30");
  assert.strictEqual((await post({ action: "post", role: "give", name: "", area: "JP Nagar", seats: 2, trip: "both", phone: "9845012345" })).statusCode, 400);
  assert.strictEqual(J(await post({ action: "post", role: "give", name: "Ravi", area: "JP Nagar", seats: 2, trip: "both", phone: "12345" })).error, "phone");
  assert.strictEqual((await post({ action: "post", role: "give", name: "Ravi", area: "JP Nagar", seats: 9, trip: "both", phone: "9845012345" })).statusCode, 400);
  assert.strictEqual((await cp.handler({ httpMethod: "GET", queryStringParameters: { ev: "other" }, headers: {} })).statusCode, 400);
  assert.deepStrictEqual(["9845012345", "09845012345", "919845012345", "+44 7700 900123", "1234567890"].map(cp._phoneOf), ["919845012345", "919845012345", "919845012345", "447700900123", ""]);
});

test("after the event the carpool is closed and its record is deleted", async () => {
  await giverAndNeeder();
  assert.ok(fakeStores["vaara-carpool"][EV]);
  at("2026-12-12T23:59:00+05:30");
  await cp.purge();
  assert.ok(fakeStores["vaara-carpool"][EV], "kept until the day is over");
  at("2026-12-13T00:00:00+05:30");
  assert.deepStrictEqual(J(await get()), { open: false });
  assert.strictEqual(fakeStores["vaara-carpool"][EV], undefined);
  await giverAndNeeder(); at("2026-12-13T01:10:00+05:30");
  await cp.purge(); // the hourly sheet watcher calls this
  assert.strictEqual(fakeStores["vaara-carpool"][EV], undefined);
});

test("the hourly sheet watcher deletes the carpool after the event", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "../netlify/functions/meal-rota-sync.js"), "utf8");
  assert.match(src, /require\("\.\/carpool\.js"\)\.purge\(\)/);
});

test("carpool taps on the main page are counted: every carpool ping is kept by the server with a stats line", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "meal-rota.html"), "utf8");
  const fn = fs.readFileSync(path.join(__dirname, "..", "netlify/functions/meal-rota.js"), "utf8");
  const names = /const EVENT_NAMES = new Set\((\[[^\]]*\])\)/.exec(fn)[1];
  const map = /var PING_NAME = (\{[^}]*\})/.exec(page)[1];
  const cps = [...map.matchAll(/(cp_\w+): "(\w+)"/g)];
  ["cp_pop", "cp_pop_go", "cp_pop_later", "cp_strip", "cp_nudge", "cp_nudge_go"].forEach(k => assert.ok(cps.some(m => m[1] === k), k + " is mapped"));
  cps.forEach(m => { assert.ok(names.includes('"' + m[2] + '"'), m[2] + " accepted"); assert.ok(fn.includes('["' + m[2] + '"'), m[2] + " has a stats line"); });
  assert.match(page, /<div id="cpStrip"><\/div>/, "the main page has the carpool strip");
  assert.match(page, /var CP_NUDGE = true/, "the connect pop out can be switched off in one place");
});

test("every tap the page counts has a name the server keeps and a plain-words line, and the grocery button says what it does", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "meal-rota.html"), "utf8");
  const fn = fs.readFileSync(path.join(__dirname, "..", "netlify/functions/meal-rota.js"), "utf8");
  const names = /const EVENT_NAMES = new Set\((\[[^\]]*\])\)/.exec(fn)[1];
  const map = /var PING_NAME = (\{[^}]*\})/.exec(page)[1];
  const all = [...map.matchAll(/(\w+): "(\w+)"/g)];
  assert.ok(all.length > 20);
  all.forEach(m => { assert.ok(names.includes('"' + m[2] + '"'), m[2] + " accepted"); assert.ok(fn.includes('["' + m[2] + '"'), m[2] + " has a stats line"); });
  ["grocery_wa_day", "grocery_copy", "nfy_open"].forEach(k => assert.ok(all.some(m => m[1] === k), k + " is mapped"));
  assert.match(page, /Send grocery list on WhatsApp/);
  assert.match(page, /Opens WhatsApp with the list typed in\. Send it to whoever is buying\./, "the button explains itself");
  assert.match(page, /Needed at school by 8:45 am on /, "the message says when the groceries are needed");
  assert.match(page, /go"\) === "yourday"/, "a meal-day reminder lands on Your day");
  assert.ok(!/Change in December communal meal dates|dateChangeNotice/.test(page), "the December date change box is gone from the top");
  assert.match(page, /addEventListener\("click", function \(e\) \{[\s\S]{0,1500}?ping\("tap"[\s\S]{0,120}?\}, true\);/, "taps are read before the page's own handlers, so a stopped tap is still counted");
});

// ---- 7 Dec: Message on WhatsApp (opt-in), leave time, keep number on edit, evening-before reminder ----
const waGet = (id, ev) => cp.handler({ httpMethod: "GET", queryStringParameters: { ev: ev || EV, wa: id }, headers: ip() });
const SUB = { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: "BPkey", auth: "authkey" } };

test("Message on WhatsApp: only for a parent who ticked it, through the server, never a number on the page", async () => {
  reset(); at("2026-12-07T18:00:00+05:30");
  const g = J(await post({ action: "post", role: "give", name: "Ravi", area: "JP Nagar", seats: 3, trip: "both", leave: "08:00", wa: true, phone: "98450 12345" }));
  const n = J(await post({ action: "post", role: "need", name: "Meera", area: "Jayanagar", seats: 1, trip: "there", phone: "9900011111" }));
  const pub = J(await get());
  assert.deepStrictEqual(pub.entries.map(e => [e.name, e.wa, e.leave]), [["Ravi", true, "08:00"], ["Meera", false, ""]]);
  assert.ok(!/98450|9845012345|99000/.test(JSON.stringify(pub)), "no number in what the page gets");
  const r = await waGet(g.id);
  assert.strictEqual(r.statusCode, 302);
  assert.match(r.headers.Location, /^https:\/\/wa\.me\/919845012345\?text=/);
  assert.match(decodeURIComponent(r.headers.Location), /Hi Ravi, I saw your Kriyothsava carpool post on the class page \(JP Nagar, there and back\)\. Do you still have a seat\?/);
  assert.strictEqual(r.headers["Cache-Control"], "no-store");
  assert.strictEqual((await waGet(n.id)).statusCode, 404, "not ticked: no way to get the number");
  assert.strictEqual((await waGet("nope")).statusCode, 404);
  assert.strictEqual((await waGet(g.id, "other")).statusCode, 400);
});

test("leave time is one of the set times; a change can leave the number blank and keeps it", async () => {
  reset(); at("2026-12-07T18:00:00+05:30");
  const g = J(await post({ action: "post", role: "give", name: "Ravi", area: "JP Nagar", seats: 2, trip: "both", leave: "3am", phone: "9845012345" }));
  assert.strictEqual(J(await get()).entries[0].leave, "", "a time not on the list is dropped");
  const e = J(await post({ action: "post", id: g.id, tok: g.tok, role: "give", name: "Ravi", area: "JP Nagar", seats: 2, trip: "both", leave: "07:45", wa: true, phone: "" }));
  assert.strictEqual(e.id, g.id);
  assert.strictEqual(e.me.leave, "07:45");
  assert.strictEqual((await waGet(g.id)).headers.Location.indexOf("https://wa.me/919845012345"), 0, "the number given first is kept");
  // a blank number is still refused for a new post, or for someone without the post's secret
  assert.strictEqual(J(await post({ action: "post", role: "need", name: "Meera", area: "Jayanagar", seats: 1, trip: "there", phone: "" })).error, "phone");
  assert.strictEqual(J(await post({ action: "post", id: g.id, tok: "wrong", role: "need", name: "X", area: "Jayanagar", seats: 1, trip: "there", phone: "" })).error, "phone");
});

test("the evening-before reminder: once, only to posts that saved this phone's notifications, never sent out on the page", async () => {
  reset(); at("2026-12-07T18:00:00+05:30");
  const g = J(await post({ action: "post", role: "give", name: "Ravi", area: "JP Nagar", seats: 2, trip: "both", phone: "9845012345", push: SUB }));
  await post({ action: "post", role: "need", name: "Meera", area: "Jayanagar", seats: 1, trip: "there", phone: "9900011111" });
  await post({ action: "post", role: "need", name: "Bad", area: "Jayanagar", seats: 1, trip: "there", phone: "9900022222", push: { endpoint: "http://x", keys: {} } });
  assert.strictEqual(J(await get(g)).me.remind, true);
  assert.ok(!/fcm\.googleapis|authkey|BPkey/.test(JSON.stringify([J(await get()), J(await get(g))])), "the subscription never goes back out");
  // a change without notifications keeps the saved one
  J(await post({ action: "post", id: g.id, tok: g.tok, role: "give", name: "Ravi", area: "JP Nagar", seats: 3, trip: "both", phone: "" }));
  const sent = [], send = async (sub, p) => { sent.push([sub.endpoint, JSON.parse(p)]); };
  // 10 Dec 2026: no reminder setting on this phone, so the default: 8:30 PM, the day before (was a fixed 7 PM).
  fakeStores["vaara-parent-reminders"] = {};
  at("2026-12-11T19:40:00+05:30"); assert.deepStrictEqual(await cp.rideReminder(undefined, send), { sent: 0, failed: 0 }, "not before 8:30 PM Friday");
  at("2026-12-11T20:40:00+05:30"); assert.deepStrictEqual(await cp.rideReminder(undefined, send), { sent: 1, failed: 0 });
  assert.strictEqual(sent[0][0], SUB.endpoint);
  assert.match(sent[0][1].title, /^Kriyothsava tomorrow, Sat 12 Dec, 9:00 AM/);
  assert.match(sent[0][1].body, /^You offered 3 seats \(there and back\)\./);
  assert.strictEqual(sent[0][1].url, "/parentplanner?carpool=1");
  at("2026-12-11T21:40:00+05:30"); await cp.rideReminder(undefined, send);
  assert.strictEqual(sent.length, 1, "never a second buzz");
  reset(); await post({ action: "post", role: "give", name: "Late", area: "JP Nagar", seats: 1, trip: "both", phone: "9845012399", push: SUB });
  at("2026-12-11T23:40:00+05:30"); await cp.rideReminder(undefined, send);
  assert.strictEqual(sent.length, 1, "not late at night");
  const src = fs.readFileSync(path.join(__dirname, "../netlify/functions/meal-rota-sync.js"), "utf8");
  assert.match(src, /require\("\.\/carpool\.js"\)\.rideReminder\(\)/, "the hourly run sends it");
});

test("the carpool reminder follows each phone's own reminder setting, words included, and logs the send", async () => {
  reset(); at("2026-12-07T18:00:00+05:30");
  const SUB2 = { endpoint: "https://fcm.googleapis.com/fcm/send/two-days", keys: { p256dh: "BPkey2", auth: "authkey2" } };
  await post({ action: "post", role: "need", name: "Asha", area: "Jayanagar", seats: 1, trip: "there", phone: "9900033333", push: SUB2 });
  const key = "anon-" + require("crypto").createHash("sha256").update(SUB2.endpoint).digest("hex").slice(0, 24);
  fakeStores["vaara-parent-reminders"] = { [key]: { key, time: "19:00", leadDays: 2, timeSet: true, leadSet: true } };
  const sent = [], send = async (sub, p) => { sent.push(JSON.parse(p)); };
  const log = console.log, lines = []; console.log = (...a) => lines.push(a.join(" "));
  try {
    at("2026-12-10T18:40:00+05:30"); await cp.rideReminder(undefined, send);
    assert.strictEqual(sent.length, 0, "not before their 7 PM");
    at("2026-12-10T19:40:00+05:30"); await cp.rideReminder(undefined, send);
  } finally { console.log = log; }
  assert.strictEqual(sent.length, 1);
  assert.match(sent[0].title, /^Kriyothsava in 2 days, Sat 12 Dec, 9:00 AM/);
  const L = JSON.parse(lines.find(l => l.indexOf("Reminder sent: ") === 0).slice(15));
  assert.deepStrictEqual(L, { event: "Kriyothsava carpool", eventDate: "2026-12-12", setting: "2 day(s) before at 19:00 (own)", computedSendTime: "2026-12-10 19:00 IST", actualSendTime: "2026-12-10 19:40 IST", subscription: key });
  fakeStores["vaara-parent-reminders"] = {};
});

test("the carpool page: share-to-class empty state, opt-in WhatsApp through the server, area list, leave time, way back row, counts kept", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "meal-rota.html"), "utf8");
  assert.ok(!/Post first|Be the first/.test(page), "the old empty state is gone");
  assert.match(page, /cpAsk: "Anjanapura Kriyothsava Sat 12 Dec, who is driving from your area\? Offer or ask a ride here:"/);
  assert.match(page, /function cpShareText\(x\) \{ return x\.cpAsk \+ " " \+ shareUrl\(\) \+ "\?carpool=1"; \}/);
  assert.match(page, /"\/\.netlify\/functions\/carpool\?ev=" \+ encodeURIComponent\(x\.carpool\) \+ "&wa="/, "the WhatsApp button goes through the server");
  assert.match(page, /if \(e\.wa\) row\.appendChild\(cpWaBtn\(x, e\)\)/, "only for a parent who ticked it");
  assert.match(page, /Class parents can message me on WhatsApp/);
  assert.match(page, /var CP_LEAVES = /);
  assert.match(page, /"Coming back \\u00b7 " \+ tm\.end \+ " pickup"/);
  assert.match(page, /vaara_cpcache_/);
  assert.ok(!/vaara_cpcache_[\s\S]{0,300}links: d\.links/.test(page), "the cached board never keeps the links (or numbers)");
  ["cp_offer", "cp_request", "cp_contact", "cp_share"].forEach(k => assert.match(page, new RegExp(k + ': "carpool_')));
});

// Pawan's review (Dec 9): the pop out was closed on every visit. It now comes only when a ride is listed: once on a
// phone, then only for a ride that phone has not seen. Runs the page's own cpPopMaybe with the board stubbed.
test("carpool pop out: only when a ride is listed, once a phone, again only for a new ride", () => {
  const vm = require("vm");
  const page = fs.readFileSync(path.join(__dirname, "..", "meal-rota.html"), "utf8");
  const src = page.slice(page.indexOf("function cpGiveIds"), page.indexOf("// The most urgent notice goes"));
  function run(state, board, mine) {
    const shown = [], saved = [];
    const ctx = { S: {}, CP: {}, CP_NUDGE: true, $: () => ({ firstChild: null }), localStorage: { removeItem() {} },
      cpEvent: () => ({ carpool: "kriyo" }), cpMine: () => !!mine, cpPopState: () => state, cpKey: k => k, renderCpStrip() {},
      cpSeen: () => [], cpLinksBy: () => [], cpPopNews() {},
      cpFetch: () => ({ then(ok) { ok(board); } }),
      cpPopIntro: (x, d, again, gives) => shown.push({ again, gives }), cpPopSave: (ev, o) => saved.push(o) };
    vm.runInNewContext(src + "; cpPopMaybe();", ctx);
    return { shown, saved };
  }
  const give = (id) => ({ id, role: "give" }), need = (id) => ({ id, role: "need" });
  assert.strictEqual(run({}, { open: true, entries: [], me: null }).shown.length, 0, "empty board: strip only");
  assert.strictEqual(run({}, { open: true, entries: [need("n1")], me: null }).shown.length, 0, "only asks, no ride: strip only");
  let r = run({}, { open: true, entries: [give("g1")], me: null });
  assert.strictEqual(r.shown.length, 1, "a ride is listed: shows once");
  assert.strictEqual(r.shown[0].again, false);
  assert.deepStrictEqual(Array.from(r.shown[0].gives), ["g1"]);
  assert.strictEqual(run({ later: "2026-12-08", gives: ["g1"] }, { open: true, entries: [give("g1")], me: null }).shown.length, 0, "same rides next day: nothing");
  r = run({ later: "2026-12-08", gives: ["g1"] }, { open: true, entries: [give("g1"), give("g2")], me: null });
  assert.strictEqual(r.shown.length, 1, "a new ride: shows again");
  assert.strictEqual(r.shown[0].again, true);
  r = run({ later: "2026-12-08", again: false }, { open: true, entries: [give("g1")], me: null });
  assert.strictEqual(r.shown.length, 0, "a phone that saw the old daily pop out is not shown it again for the same rides");
  assert.deepStrictEqual(Array.from(r.saved[0].gives), ["g1"]);
  assert.strictEqual(run({}, { open: true, entries: [give("g1")], me: { id: "g1" } }, true).shown.length, 0, "never to a phone that posted");
  assert.ok(!/st\.later !== today/.test(page), "the once-a-day rule is gone");
});
