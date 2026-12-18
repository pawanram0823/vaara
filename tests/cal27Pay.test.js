// The 2027 calendar's payment check: files unlock only for a payment Razorpay reported to the signed webhook.
// In-memory blob stores; proves the functions' logic, NOT that Razorpay's webhook is switched on for these pages.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("node:module");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const stores = {};
function fakeGetStore(arg) {
  const name = typeof arg === "string" ? arg : arg.name;
  const d = (stores[name] = stores[name] || {});
  return {
    async get(k, o) { return d[k] === undefined ? null : (o && o.type === "json" ? JSON.parse(JSON.stringify(d[k])) : d[k]); },
    async set(k, v) { d[k] = typeof v === "string" ? JSON.parse(v) : v; },
    async setJSON(k, v) { d[k] = JSON.parse(JSON.stringify(v)); },
    async delete(k) { delete d[k]; },
  };
}
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "@netlify/blobs") return { getStore: fakeGetStore };
  return realLoad.call(this, request, ...rest);
};
process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";
const pay = require("../netlify/functions/cal27-pay.js");
const webhook = require("../netlify/functions/razorpay-webhook.js");
test.after(() => { Module._load = realLoad; });
test.beforeEach(() => { for (const k of Object.keys(stores)) delete stores[k]; });

const DEV = "abcdefghijkl0123", DEV2 = "zzzzzzzzzzzz9999";
const call = (body, ip) => pay.handler({ httpMethod: "POST", headers: { origin: "https://getvaara.com", "x-nf-client-connection-ip": ip || "1.1.1.1" }, body: JSON.stringify(body) }).then((r) => JSON.parse(r.body));
function hook(entity) {
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity } } });
  const sig = crypto.createHmac("sha256", "whsec").update(body).digest("hex");
  return webhook.handler({ headers: { "x-razorpay-signature": sig }, body });
}
const paid99 = { id: "pay_ABC123", amount: 9900, currency: "INR", email: "Asha@Example.com", contact: "+919876543210" };

test("no payment, no files: a claim with nothing from Razorpay is refused", async () => {
  const r = await call({ action: "claim", who: "asha@example.com", tier: "99", device: DEV });
  assert.strictEqual(r.error, "not_found");
});

test("a ₹99 payment from the signed webhook unlocks by email or phone, in any form", async () => {
  const w = await hook(paid99);
  assert.strictEqual(w.body, "cal27_recorded");
  assert.ok(!stores["vaara-subscriptions"], "a calendar payment must not grant a meal-plan subscription");
  const byEmail = await call({ action: "claim", who: "  asha@example.COM ", tier: "99", device: DEV });
  assert.strictEqual(byEmail.ok, true); assert.strictEqual(byEmail.tier, "99");
  const byPhone = await call({ action: "claim", who: "098765 43210", tier: "99", device: DEV });
  assert.strictEqual(byPhone.ok, true);
  const v = await call({ action: "verify", token: byEmail.token, device: DEV });
  assert.deepStrictEqual(v, { ok: true, tier: "99" });
});

test("nothing typed in clear: the store keeps hashes, not the email or phone", async () => {
  await hook(paid99);
  const dump = JSON.stringify(stores["vaara-cal27-pay"]);
  assert.ok(!/asha|9876543210/i.test(dump));
});

test("a fake webhook (wrong signature) records nothing", async () => {
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: paid99 } } });
  const r = await webhook.handler({ headers: { "x-razorpay-signature": "0".repeat(64) }, body });
  assert.strictEqual(r.statusCode, 401);
  assert.strictEqual((await call({ action: "claim", who: "asha@example.com", tier: "49", device: DEV })).error, "not_found");
});

test("a ₹49 payment does not unlock the ₹99 print file", async () => {
  await hook({ ...paid99, id: "pay_49", amount: 4900 });
  assert.strictEqual((await call({ action: "claim", who: "asha@example.com", tier: "99", device: DEV })).error, "not_found");
  assert.strictEqual((await call({ action: "claim", who: "asha@example.com", tier: "49", device: DEV })).tier, "49");
});

test("one payment unlocks 3 phones, then it is used up; the same phone can always claim again", async () => {
  await hook(paid99);
  for (const d of [DEV, DEV2, "cccccccccccc1111"]) assert.strictEqual((await call({ action: "claim", who: "asha@example.com", tier: "99", device: d })).ok, true);
  assert.strictEqual((await call({ action: "claim", who: "asha@example.com", tier: "99", device: "dddddddddddd2222" })).error, "used_up");
  assert.strictEqual((await call({ action: "claim", who: "asha@example.com", tier: "99", device: DEV })).ok, true);
});

test("a token is tied to its phone and cannot be forged or edited", async () => {
  await hook(paid99);
  const { token } = await call({ action: "claim", who: "asha@example.com", tier: "99", device: DEV });
  assert.strictEqual((await call({ action: "verify", token, device: DEV2 })).error, "bad_token");
  await call({ action: "claim", who: "asha@example.com", tier: "99", device: DEV2 }); // even once that phone has claimed too
  assert.strictEqual((await call({ action: "verify", token, device: DEV2 })).error, "bad_token");
  const [b] = token.split(".");
  const forged = Buffer.from("pay_ABC123|99|" + DEV2).toString("base64url") + "." + token.split(".")[1];
  assert.strictEqual((await call({ action: "verify", token: forged, device: DEV2 })).error, "bad_token");
  assert.strictEqual((await call({ action: "verify", token: b + ".00", device: DEV })).error, "bad_token");
  assert.strictEqual((await call({ action: "verify", token: "anything", device: DEV })).error, "bad_token");
});

test("the meal-plan amounts that are not calendar prices still go to the old subscription path", async () => {
  const r = await hook({ ...paid99, id: "pay_q", amount: 29900 });
  assert.strictEqual(r.body, "access_granted");
});

test("the calendar page has no honour-system unlock left", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "calendar-2027.html"), "utf8");
  assert.doesNotMatch(html, /I have paid, give me my files/);
  assert.doesNotMatch(html, /localStorage\.setItem\(PAID_KEY/);
  assert.doesNotMatch(html, /\[\?&\]paid=\(49\|99\)/);
  // 18 Dec 2026: the page no longer calls the payment function at all (the calendar tool is free).
  assert.doesNotMatch(html, /action: "verify"|action: "claim"|action: "owner"/);
});

// Owner downloads (7 Dec 2026): Pawan's phone unlocks with the private stats key, never buyers.
const OWNER_KEY = "owner-key-0123456789abcdef";
test("the owner key unlocks the print tier for that phone, and is checked again on each download", async () => {
  process.env.CAL_STATS_KEY = OWNER_KEY;
  try {
    const r = await call({ action: "owner", key: OWNER_KEY, device: DEV });
    assert.strictEqual(r.ok, true); assert.strictEqual(r.tier, "99");
    assert.deepStrictEqual(await call({ action: "verify", token: r.token, key: OWNER_KEY, device: DEV }), { ok: true, tier: "99" });
    // without the key, or with an old key after it is changed in Netlify, the token stops working
    assert.strictEqual((await call({ action: "verify", token: r.token, device: DEV })).error, "bad_token");
    process.env.CAL_STATS_KEY = "a-new-owner-key-9876543210";
    assert.strictEqual((await call({ action: "verify", token: r.token, key: OWNER_KEY, device: DEV })).error, "bad_token");
    // the token is tied to the phone it was made for
    process.env.CAL_STATS_KEY = OWNER_KEY;
    assert.strictEqual((await call({ action: "verify", token: r.token, key: OWNER_KEY, device: DEV2 })).error, "bad_token");
  } finally { delete process.env.CAL_STATS_KEY; }
});

test("no free unlock for buyers: a wrong, empty or short key, or no key set up, gets nothing", async () => {
  process.env.CAL_STATS_KEY = OWNER_KEY;
  try {
    for (const key of ["", "x", OWNER_KEY + "x", OWNER_KEY.slice(0, -1), undefined]) {
      const r = await call({ action: "owner", key, device: DEV });
      assert.strictEqual(r.error, "not_owner"); assert.ok(!r.token);
    }
    process.env.CAL_STATS_KEY = "short";
    assert.strictEqual((await call({ action: "owner", key: "short", device: DEV })).error, "not_owner");
    delete process.env.CAL_STATS_KEY;
    assert.strictEqual((await call({ action: "owner", key: "", device: DEV })).error, "not_owner");
  } finally { delete process.env.CAL_STATS_KEY; }
});

test("an owner token made with a forged signature is refused", async () => {
  process.env.CAL_STATS_KEY = OWNER_KEY;
  try {
    const fake = Buffer.from("owner|99|" + DEV).toString("base64url") + "." + "0".repeat(64);
    assert.strictEqual((await call({ action: "verify", token: fake, key: OWNER_KEY, device: DEV })).error, "bad_token");
  } finally { delete process.env.CAL_STATS_KEY; }
});
