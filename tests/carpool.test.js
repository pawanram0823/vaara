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
