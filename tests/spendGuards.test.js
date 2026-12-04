// The endpoints that spend money (AI calls) now check the caller's origin and are rate limited per IP; the payment
// webhook compares signatures in constant time; admin half-month grants really add days.
// In-memory blob stores; proves the functions' logic, NOT that Netlify enforces anything live.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("node:module");
const crypto = require("node:crypto");

const stores = {};
function fakeGetStore(arg) {
  const name = typeof arg === "string" ? arg : arg.name;
  const d = (stores[name] = stores[name] || {});
  return {
    async get(k, o) { return d[k] === undefined ? null : (o && o.type === "json" ? JSON.parse(JSON.stringify(d[k])) : d[k]); },
    async set(k, v) { d[k] = typeof v === "string" ? JSON.parse(v) : v; },
    async setJSON(k, v) { d[k] = JSON.parse(JSON.stringify(v)); },
    async delete(k) { delete d[k]; },
    async list({ prefix }) { return { blobs: Object.keys(d).filter((k) => k.startsWith(prefix || "")).map((key) => ({ key })) }; },
  };
}
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "@netlify/blobs") return { getStore: fakeGetStore };
  return realLoad.call(this, request, ...rest);
};
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.SARVAM_API_KEY = "test-key";
process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";
process.env.ADMIN_KEY = "adminkey";
const surprise = require("../netlify/functions/surprise.js");
const recipe = require("../netlify/functions/recipe.js");
const parse = require("../netlify/functions/parse-household.js");
const rate = require("../netlify/functions/_rate-limit.js");
const webhook = require("../netlify/functions/razorpay-webhook.js");
const admin = require("../netlify/functions/admin.js");
test.after(() => { Module._load = realLoad; });
test.beforeEach(() => { for (const k of Object.keys(stores)) delete stores[k]; });

const OK = { origin: "https://getvaara.com", "x-nf-client-connection-ip": "1.2.3.4" };

test("surprise and recipe refuse a caller that is not the Vaara site", async () => {
  for (const mod of [surprise, recipe]) {
    const none = await mod.handler({ httpMethod: "POST", headers: {}, body: "{}" });
    assert.strictEqual(none.statusCode, 403);
    const evil = await mod.handler({ httpMethod: "POST", headers: { origin: "https://evil.example.com" }, body: "{}" });
    assert.strictEqual(evil.statusCode, 403);
  }
});

test("a request from the Vaara site gets past the origin check (and fails later only for its own bad input)", async () => {
  const r = await surprise.handler({ httpMethod: "POST", headers: OK, body: JSON.stringify({ prompt: "" }) });
  assert.strictEqual(r.statusCode, 400); // "No ingredients provided", not 403
});

test("rate limit: the 31st surprise call from one IP in 10 minutes is refused, a different IP is not", async () => {
  const call = (ip) => surprise.handler({ httpMethod: "POST", headers: { ...OK, "x-nf-client-connection-ip": ip }, body: JSON.stringify({ prompt: "" }) });
  for (let i = 0; i < 30; i++) assert.strictEqual((await call("9.9.9.9")).statusCode, 400);
  assert.strictEqual((await call("9.9.9.9")).statusCode, 429);
  assert.strictEqual((await call("8.8.8.8")).statusCode, 400);
});

test("rate limit window resets, and a storage failure lets the request through (never locks parents out)", async () => {
  const ev = { headers: { "x-nf-client-connection-ip": "5.5.5.5" } };
  assert.strictEqual(await rate.overLimit(ev, "t", 1, 1000), false);
  assert.strictEqual(await rate.overLimit(ev, "t", 1, 1000), true);
  const bucket = stores["vaara-rate-limits"];
  bucket["t-5.5.5.5"].w -= 1; // pretend the window rolled over
  assert.strictEqual(await rate.overLimit(ev, "t", 1, 1000), false);
  const broken = Module._load;
  Module._load = function (r, ...rest) { if (r === "@netlify/blobs") return { getStore: () => { throw new Error("down"); } }; return broken.call(this, r, ...rest); };
  delete require.cache[require.resolve("../netlify/functions/_rate-limit.js")];
  const rl2 = require("../netlify/functions/_rate-limit.js");
  assert.strictEqual(await rl2.overLimit(ev, "t", 1, 1000), false);
  Module._load = broken;
  delete require.cache[require.resolve("../netlify/functions/_rate-limit.js")]; // drop the deliberately broken copy
});

test("parse-household stays open to other origins (on purpose) but is rate limited", async () => {
  const call = () => parse.handler({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": "7.7.7.7" }, body: "not json" });
  for (let i = 0; i < 20; i++) assert.strictEqual((await call()).statusCode, 400);
  assert.strictEqual((await call()).statusCode, 429);
});

// ---- payment webhook ----
const sign = (raw) => crypto.createHmac("sha256", "whsec").update(raw).digest("hex");
const wh = (raw, sig) => webhook.handler({ httpMethod: "POST", headers: { "x-razorpay-signature": sig }, body: raw });

test("webhook: a wrong, short, or empty-length signature is refused; the right one is accepted", async () => {
  const raw = JSON.stringify({ event: "something.else" });
  assert.strictEqual((await wh(raw, "deadbeef")).statusCode, 401);
  assert.strictEqual((await wh(raw, sign(raw).slice(0, -1))).statusCode, 401);
  assert.strictEqual((await wh(raw, "0".repeat(64))).statusCode, 401);
  assert.strictEqual((await wh(raw, sign(raw))).statusCode, 200);
});

// 4 Dec 2026: ₹49 and ₹99 are now the 2027 calendar's prices (the meal-plan pages were switched off on 27 Nov),
// so this test moved from the ₹99 monthly plan to the ₹299 quarterly one. It still proves a genuine signed payment
// grants access; the calendar's own path is tested in cal27Pay.test.js.
test("webhook: a captured ₹299 payment still grants 90 days (the compare change did not break payments)", async () => {
  const raw = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_1", amount: 29900, currency: "INR", email: "Pay@Example.com" } } } });
  const r = await wh(raw, sign(raw));
  assert.strictEqual(r.body, "access_granted");
  const sub = stores["vaara-subscriptions"]["sub-pay@example.com"];
  assert.strictEqual(sub.plan, "quarterly");
  const days = (new Date(sub.until) - Date.now()) / 86400000;
  assert.ok(days > 89 && days < 91);
});

// ---- admin grants ----
const grant = (months) => admin.handler({ httpMethod: "GET", queryStringParameters: { key: "adminkey", action: "grant", email: "g@example.com", months: String(months) } });
const untilDays = () => (new Date(stores["vaara-subscriptions"]["sub-g@example.com"].until) - Date.now()) / 86400000;

test("admin: a half-month grant now adds about 15 days (it used to add none while saying Granted)", async () => {
  await grant(0.5);
  assert.ok(untilDays() > 14 && untilDays() < 16, "got " + untilDays());
});

test("admin: whole months are still calendar months, and grants stack on remaining time", async () => {
  await grant(1);
  assert.ok(untilDays() > 27 && untilDays() < 32);
  await grant(0.5);
  assert.ok(untilDays() > 42 && untilDays() < 48);
});
