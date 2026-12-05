// Private stats for the 2027 photo calendar. Blobs are an in-memory fake.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");
const stores = {};
function fakeGetStore({ name }) {
  const d = stores[name] || (stores[name] = {});
  return { async get(k) { return d[k] !== undefined ? JSON.parse(JSON.stringify(d[k])) : null; }, async setJSON(k, v) { d[k] = JSON.parse(JSON.stringify(v)); } };
}
const orig = Module.prototype.require;
Module.prototype.require = function (id) { return id === "@netlify/blobs" ? { getStore: fakeGetStore } : orig.apply(this, arguments); };
const fn = require("../netlify/functions/calendar-stats.js");
Module.prototype.require = orig;
const H = { origin: "https://getvaara.com", "user-agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36" };
let ip = 0;
const post = b => fn.handler({ httpMethod: "POST", headers: Object.assign({ "x-nf-client-connection-ip": "9.9.9." + (++ip) }, H), body: JSON.stringify(b) });
const KEY = "k".repeat(20);
const get = key => fn.handler({ httpMethod: "GET", headers: key ? { "x-stats-key": key } : {}, queryStringParameters: {} });

test("counts every metric and keeps no personal data", async () => {
  process.env.CAL_STATS_KEY = KEY;
  await post({ name: "open", vid: "aaaaaaaa" }); await post({ name: "open", vid: "aaaaaaaa" }); await post({ name: "open", vid: "bbbbbbbb" });
  await post({ name: "upload_start", vid: "aaaaaaaa" });
  await post({ name: "photos_added", vid: "aaaaaaaa", n: 4 });
  await post({ name: "dates_added", vid: "aaaaaaaa", n: 3 });
  await post({ name: "preview", vid: "aaaaaaaa" }); await post({ name: "generate", vid: "aaaaaaaa" });
  await post({ name: "pay_digital", vid: "aaaaaaaa" }); await post({ name: "pay_print", vid: "bbbbbbbb" });
  await post({ name: "claimed_digital", vid: "aaaaaaaa" }); await post({ name: "claimed_print", vid: "bbbbbbbb" });
  await post({ name: "ics", vid: "aaaaaaaa" });
  await post({ name: "error", vid: "aaaaaaaa", msg: "boom from me@x.com 9886811216", page: "s4" });
  const r = JSON.parse((await get(KEY)).body);
  for (const w of [r.last24h, r.last7d]) {
    assert.equal(w.opens, 3); assert.equal(w.devices, 2); assert.equal(w.upload_start, 1); assert.equal(w.photos_added, 4);
    assert.equal(w.dates_added, 3); assert.equal(w.preview, 1); assert.equal(w.generate, 1);
    assert.equal(w.pay_digital, 1); assert.equal(w.pay_print, 1); assert.equal(w.claimed_digital, 1); assert.equal(w.claimed_print, 1);
    assert.equal(w.claimed_revenue, 148); assert.equal(w.ics, 1); assert.equal(w.errors, 1);
  }
  assert.equal(r.errors[0].browser, "Chrome 126 on Android");
  assert.ok(!/me@x\.com|9886811216/.test(r.errors[0].message), "email and phone number scrubbed");
  assert.ok(!JSON.stringify(r).includes("aaaaaaaa"), "full visitor id never returned");
  assert.ok(r.generatedAt);
});

test("reading needs the key; wrong origin and junk are refused or ignored", async () => {
  process.env.CAL_STATS_KEY = KEY;
  assert.equal((await get("")).statusCode, 403);
  assert.equal((await get("wrong".repeat(5))).statusCode, 403);
  delete process.env.CAL_STATS_KEY;
  assert.equal((await get(KEY)).statusCode, 403, "no key set means nobody can read");
  process.env.CAL_STATS_KEY = KEY;
  assert.equal((await fn.handler({ httpMethod: "POST", headers: { origin: "https://evil.example" }, body: "{}" })).statusCode, 403);
  const before = JSON.parse((await get(KEY)).body).last7d.opens;
  await post({ name: "hack", vid: "cccccccc" }); await post({ name: "photos_added", n: 0 });
  assert.equal(JSON.parse((await get(KEY)).body).last7d.opens, before);
  assert.equal((await fn.handler({ httpMethod: "DELETE", headers: {} })).statusCode, 405);
});
