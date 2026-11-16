const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const store = {};
const origReq = Module.prototype.require;
Module.prototype.require = function (id) {
  return id === "@netlify/blobs" ? { connectLambda: () => {}, getStore: () => ({ async get(k) { return store[k] ? JSON.parse(JSON.stringify(store[k])) : null; }, async setJSON(k, v) { store[k] = v; } }) } : origReq.apply(this, arguments);
};
const fn = require("../netlify/functions/dues-lookup.js");
Module.prototype.require = origReq;
const call = (body, ip = "1.1.1.1") => fn.handler({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": ip }, body: JSON.stringify(body) }).then(r => ({ code: r.statusCode, ...JSON.parse(r.body) }));
let n = 0; const ip = () => "10.0.0." + (++n); // fresh visitor per check, so the limit doesn't interfere

test("right house and last 4 digits: shows only that owner, house and amount", async () => {
  const r = await call({ house: "23a", last4: "9425" }, ip());
  assert.deepStrictEqual(r, { code: 200, status: "due", owner: "Anand Kumar", house: "23A", due: 6000 });
});

test("a house with two numbers accepts the last 4 of either", async () => {
  assert.strictEqual((await call({ house: "52", last4: "4256" }, ip())).status, "due");
  assert.strictEqual((await call({ house: "52", last4: "7620" }, ip())).status, "due");
});

test("wrong digits, unknown house, no number on file and already paid all look exactly the same", async () => {
  const wrong = await call({ house: "23A", last4: "0000" }, ip());
  const unknown = await call({ house: "999", last4: "9425" }, ip());
  const noPhone = await call({ house: "4", last4: "1234" }, ip());
  assert.strictEqual(wrong.status, "none");
  assert.deepStrictEqual(wrong, unknown, "a wrong guess must not reveal that the house is on the list");
  assert.deepStrictEqual(wrong, noPhone);
  assert.ok(!/Anand|23A/.test(JSON.stringify(wrong)), "nothing about the house leaks");
});

test("marking a house paid in the data file stops it showing dues", async () => {
  const p = path.join(__dirname, "../private/dues.json");
  const DATA = require(p);
  const h = DATA.houses.find(x => x.house === "90");
  h.paid = true;
  try { assert.strictEqual(fn.lookup("90", "5178").status, "none"); } finally { h.paid = false; }
  assert.strictEqual(fn.lookup("90", "5178").status, "due");
});

test("5 tries per visitor per 10 minutes, then a wait message", async () => {
  const me = "9.9.9.9";
  for (let i = 0; i < 5; i++) assert.strictEqual((await call({ house: "2", last4: "000" + i }, me)).code, 200);
  const sixth = await call({ house: "2", last4: "6850" }, me);
  assert.strictEqual(sixth.code, 429);
  assert.ok(!sixth.owner, "even the right answer is withheld once the limit is hit");
  assert.strictEqual((await call({ house: "2", last4: "6850" }, "8.8.8.8")).status, "due", "another visitor is unaffected");
});

test("the data file holds no remarks and no full phone numbers, and the page never loads it", () => {
  const raw = fs.readFileSync(path.join(__dirname, "../private/dues.json"), "utf8");
  assert.ok(!/\d{6,}/.test(raw), "no full numbers");
  assert.ok(!/remark|not pay|Anti|picking/i.test(raw), "no committee remarks");
  const page = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.ok(!/dues\.json|private\//.test(page));
  const toml = fs.readFileSync(path.join(__dirname, "../netlify.toml"), "utf8");
  assert.match(toml, /publish = "public"/, "only public/ is served, so the house list can't be downloaded");
  assert.deepStrictEqual(fs.readdirSync(path.join(__dirname, "../public")), ["index.html"], "nothing else is in the public folder");
});

test("bad input gets a plain message, not an error page", async () => {
  const r = await call({ house: "", last4: "12" }, ip());
  assert.strictEqual(r.code, 400);
  assert.match(r.message, /house number/);
});
