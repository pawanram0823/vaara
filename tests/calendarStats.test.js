// Private stats for the 2027 photo calendar. Blobs are an in-memory fake.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");
const stores = {};
function fakeGetStore({ name }) {
  const d = stores[name] || (stores[name] = {});
  return { async get(k) { return d[k] !== undefined ? JSON.parse(JSON.stringify(d[k])) : null; }, async setJSON(k, v) { d[k] = JSON.parse(JSON.stringify(v)); },
    async list({ prefix } = {}) { return { blobs: Object.keys(d).filter(k => !prefix || k.startsWith(prefix)).map(key => ({ key })) }; } };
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

test("Pick my photos and the finished-calendar screen are counted and shown", async () => {
  process.env.CAL_STATS_KEY = KEY;
  const b = JSON.parse((await get(KEY)).body).last24h;
  await post({ name: "start", vid: "dddddddd" }); await post({ name: "result", vid: "dddddddd" }); await post({ name: "result", vid: "dddddddd" });
  const a = JSON.parse((await get(KEY)).body).last24h;
  assert.equal(a.start - b.start, 1); assert.equal(a.result - b.result, 2);
});

test("Claude's own checks, test browsers and crawlers are never counted", async () => {
  process.env.CAL_STATS_KEY = KEY;
  const before = JSON.parse((await get(KEY)).body).last7d.opens;
  for (const ua of ["Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)", "Mozilla/5.0 Claude-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/126.0.0.0 Safari/537.36", "Googlebot/2.1", "curl/8.4.0", ""]) {
    await fn.handler({ httpMethod: "POST", headers: { origin: "https://getvaara.com", "user-agent": ua, "x-nf-client-connection-ip": "8.8.8." + (++ip) }, body: JSON.stringify({ name: "open", vid: "eeeeeeee" }) });
  }
  assert.equal(JSON.parse((await get(KEY)).body).last7d.opens, before);
  assert.equal(fn._isAutomated(H["user-agent"]), false, "a real phone browser still counts");
});

test("payments Razorpay confirmed are counted by tier and window, with nothing personal", async () => {
  process.env.CAL_STATS_KEY = KEY;
  const pay = stores["vaara-cal27-pay"] || (stores["vaara-cal27-pay"] = {});
  const now = Date.now();
  pay["p-a1"] = { id: "pay_a1", amount: 4900, at: now - 3600000, devices: ["x"] };
  pay["p-a2"] = { id: "pay_a2", amount: 9900, at: now - 2 * 86400000, devices: [] };
  pay["p-a3"] = { id: "pay_a3", amount: 9900, at: now - 9 * 86400000, devices: [] };
  pay["e-hash"] = ["p-a1"];
  const r = JSON.parse((await get(KEY)).body);
  assert.equal(r.last24h.confirmed_49, 1); assert.equal(r.last24h.confirmed_99, 0); assert.equal(r.last24h.confirmed_revenue, 49);
  assert.equal(r.last7d.confirmed_49, 1); assert.equal(r.last7d.confirmed_99, 1); assert.equal(r.last7d.confirmed_revenue, 148);
  assert.ok(!JSON.stringify(r).includes("pay_a"), "payment ids never returned");
});

test("the no-key counts page shows totals only: no device ids, no error text, cached", async () => {
  process.env.CAL_STATS_KEY = KEY;
  await post({ name: "open", vid: "ffffffff" });
  await post({ name: "error", vid: "ffffffff", msg: "secret message about Anagha", page: "s3" });
  const res = await fn.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { view: "public" } });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["Content-Type"], /text\/plain/);
  assert.match(res.headers["Netlify-CDN-Cache-Control"], /s-maxage=900/);
  assert.match(res.body, /Tapped Pick my photos/); assert.match(res.body, /Reached their finished calendar/);
  assert.match(res.body, /Payments Razorpay confirmed, Rs 99/); assert.match(res.body, /By day/);
  assert.ok(!/ffffff|v-[0-9a-f]{6}|Anagha|secret message|pay_a/.test(res.body), "nothing about any person or device");
  assert.equal((await fn.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { view: "other" } })).statusCode, 403, "the full feed still needs the key");
  delete process.env.CAL_STATS_KEY;
  assert.equal((await fn.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { view: "public" } })).statusCode, 200, "counts page works without the key set");
});

test("getvaara.com/2027-stats works even when Netlify passes only the visitor's own path", async () => {
  delete process.env.CAL_STATS_KEY;
  const res = await fn.handler({ httpMethod: "GET", path: "/2027-stats", rawUrl: "https://getvaara.com/2027-stats", headers: {}, queryStringParameters: {} });
  assert.equal(res.statusCode, 200); assert.match(res.body, /usage counts/);
  const other = await fn.handler({ httpMethod: "GET", path: "/.netlify/functions/calendar-stats", headers: {}, queryStringParameters: {} });
  assert.equal(other.statusCode, 403, "the keyed feed is unchanged");
});
