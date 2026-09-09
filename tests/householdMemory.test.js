const { test } = require("node:test");
const assert = require("node:assert");
const Module = require("module");

// Mock @netlify/blobs in-memory so this test doesn't need real network/creds.
// Same technique for both: intercept the require() call for this one module
// only, everything else still resolves normally.
const fakeStores = {};
function fakeGetStore({ name }) {
  if (!fakeStores[name]) fakeStores[name] = {};
  const data = fakeStores[name];
  return {
    async get(key, opts) {
      return data[key] !== undefined ? data[key] : null;
    },
    async setJSON(key, value) {
      data[key] = value;
    },
  };
}
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "@netlify/blobs") return { getStore: fakeGetStore };
  return originalRequire.apply(this, arguments);
};
const { handler } = require("../netlify/functions/household-memory.js");
Module.prototype.require = originalRequire; // restore immediately after loading

const ORIGIN_HEADERS = { origin: "https://vaaram.netlify.app" };

function post(body) {
  return handler({ httpMethod: "POST", headers: ORIGIN_HEADERS, body: JSON.stringify(body) });
}
function get(email) {
  return handler({ httpMethod: "GET", headers: ORIGIN_HEADERS, queryStringParameters: { email } });
}

test("rejects requests from a disallowed origin", async () => {
  const res = await handler({ httpMethod: "GET", headers: { origin: "https://evil.example.com" }, queryStringParameters: { email: "a@b.com" } });
  assert.strictEqual(res.statusCode, 403);
});

test("rejects an invalid signal type", async () => {
  const res = await post({ email: "test1@example.com", dish: "Beans Poriyal", signal: "not_a_real_signal" });
  assert.strictEqual(res.statusCode, 400);
});

test("a dish kept 2+ times with zero swaps becomes a favorite", async () => {
  const email = "test2@example.com";
  await post({ email, dish: "Beans Poriyal", signal: "kept" });
  await post({ email, dish: "Beans Poriyal", signal: "kept" });
  const res = await get(email);
  const body = JSON.parse(res.body);
  assert.ok(body.favorites.includes("Beans Poriyal"));
});

test("a dish swapped 2+ times with zero keeps goes in avoid, not favorites", async () => {
  const email = "test3@example.com";
  await post({ email, dish: "Bitter Gourd Poriyal", signal: "swapped" });
  await post({ email, dish: "Bitter Gourd Poriyal", signal: "swapped" });
  const res = await get(email);
  const body = JSON.parse(res.body);
  assert.ok(body.avoid.includes("Bitter Gourd Poriyal"));
  assert.ok(!body.favorites.includes("Bitter Gourd Poriyal"));
});

test("a dish both kept and swapped at least once lands in neither list -- mixed signal, not a confident pattern yet", async () => {
  const email = "test4@example.com";
  await post({ email, dish: "Cabbage Thoran", signal: "kept" });
  await post({ email, dish: "Cabbage Thoran", signal: "kept" });
  await post({ email, dish: "Cabbage Thoran", signal: "swapped" });
  const res = await get(email);
  const body = JSON.parse(res.body);
  assert.ok(!body.favorites.includes("Cabbage Thoran"));
  assert.ok(!body.avoid.includes("Cabbage Thoran"));
});

test("a single occurrence (kept once) is not enough to call it a favorite -- needs a real pattern, not one data point", async () => {
  const email = "test5@example.com";
  await post({ email, dish: "Idli", signal: "kept" });
  const res = await get(email);
  const body = JSON.parse(res.body);
  assert.ok(!body.favorites.includes("Idli"));
});

test("a dish ordered in 2+ times shows up in orderedInsteadOfCooked", async () => {
  const email = "test6@example.com";
  await post({ email, dish: "Vendakkai Sambar", signal: "ordered_in" });
  await post({ email, dish: "Vendakkai Sambar", signal: "ordered_in" });
  const res = await get(email);
  const body = JSON.parse(res.body);
  assert.ok(body.orderedInsteadOfCooked.includes("Vendakkai Sambar"));
});

test("a household with no recorded signals yet reports hasHistory: false", async () => {
  const res = await get("brandnew@example.com");
  const body = JSON.parse(res.body);
  assert.strictEqual(body.hasHistory, false);
  assert.deepStrictEqual(body.favorites, []);
});
