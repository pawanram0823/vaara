// Profile ownership: an email alone no longer opens or changes a claimed profile. In-memory blob stores and a stubbed
// Google tokeninfo call, so this proves the function's logic, NOT that Google or Netlify Blobs behave the same live.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("node:module");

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
const auth = require("../netlify/functions/_auth.js");
const profile = require("../netlify/functions/profile.js");
const restore = require("../netlify/functions/restore-token.js");
test.after(() => { Module._load = realLoad; });
test.beforeEach(() => { for (const k of Object.keys(stores)) delete stores[k]; });

// Stub Google: token "good:<email>" verifies as that email; anything else fails.
const realFetch = global.fetch;
global.fetch = async (url) => {
  const m = String(url).match(/id_token=(.+)$/);
  const tok = m ? decodeURIComponent(m[1]) : "";
  if (tok.startsWith("good:")) return { ok: true, json: async () => ({ aud: auth.GOOGLE_CLIENT_ID, email: tok.slice(5), email_verified: "true" }) };
  return { ok: false, json: async () => ({}) };
};
test.after(() => { global.fetch = realFetch; });

const ORIGIN = { origin: "https://getvaara.com" };
const J = (r) => JSON.parse(r.body);
const get = (q, h) => profile.handler({ httpMethod: "GET", headers: { ...ORIGIN, ...(h || {}) }, queryStringParameters: q });
const post = (b, h) => profile.handler({ httpMethod: "POST", headers: { ...ORIGIN, ...(h || {}) }, body: JSON.stringify(b) });
const rpost = (b, h) => restore.handler({ httpMethod: "POST", headers: { ...ORIGIN, ...(h || {}) }, body: JSON.stringify(b) });
const rget = (q) => restore.handler({ httpMethod: "GET", headers: ORIGIN, queryStringParameters: q });

const ME = "mum@example.com", EVIL = "evil@example.com";

test("first Google sign-in claims the profile and hands back an owner key", async () => {
  await post({ email: ME, profile: { name: "Mum", diet: "jain" } }); // saved before Google sign-in: unclaimed
  const r = await get({ email: ME, idToken: "good:" + ME });
  assert.strictEqual(r.statusCode, 200);
  assert.ok(J(r).ownerKey && J(r).ownerKey.length >= 32);
  assert.strictEqual(J(r).profile.diet, "jain");
});

test("ATTACK: once claimed, an email alone can no longer read the profile", async () => {
  await post({ email: ME, profile: { name: "Mum", diet: "jain" } });
  await get({ email: ME, idToken: "good:" + ME }); // claim
  const r = await get({ email: ME });
  assert.strictEqual(r.statusCode, 403);
  assert.ok(!J(r).profile);
  assert.strictEqual((await get({ email: ME }, { "x-vaara-key": "guessed" })).statusCode, 403);
});

test("the owner key reads it back, on any device that holds it", async () => {
  await post({ email: ME, profile: { name: "Mum", diet: "jain" } });
  const key = J(await get({ email: ME, idToken: "good:" + ME })).ownerKey;
  const r = await get({ email: ME }, { "x-vaara-key": key });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(J(r).profile.name, "Mum");
});

test("ATTACK: a claimed profile can't be overwritten without proof (allergy and diet notes stay put)", async () => {
  await post({ email: ME, profile: { name: "Mum", diet: "jain" } });
  const key = J(await get({ email: ME, idToken: "good:" + ME })).ownerKey;
  const bad = await post({ email: ME, profile: { name: "Hacked", diet: "nonveg" } });
  assert.strictEqual(bad.statusCode, 401);
  assert.strictEqual((await post({ email: ME, profile: { name: "Hacked" } }, { "x-vaara-key": "nope" })).statusCode, 401);
  // someone else's valid Google token is not proof of Mum's email
  assert.strictEqual((await post({ email: ME, profile: { name: "Hacked" }, idToken: "good:" + EVIL })).statusCode, 401);
  const still = J(await get({ email: ME }, { "x-vaara-key": key }));
  assert.strictEqual(still.profile.diet, "jain");
});

test("the owner can still save (key, or a fresh Google token), and the key survives a save", async () => {
  await post({ email: ME, profile: { name: "Mum", diet: "jain" } });
  const key = J(await get({ email: ME, idToken: "good:" + ME })).ownerKey;
  assert.strictEqual((await post({ email: ME, profile: { name: "Mum", diet: "veg" } }, { "x-vaara-key": key })).statusCode, 200);
  assert.strictEqual((await post({ email: ME, profile: { name: "Mum", diet: "vegan" }, idToken: "good:" + ME })).statusCode, 200);
  const r = await get({ email: ME }, { "x-vaara-key": key });
  assert.strictEqual(J(r).profile.diet, "vegan");
});

test("a brand-new account's first save with a Google token claims it", async () => {
  const r = await post({ email: ME, profile: { name: "New" }, idToken: "good:" + ME });
  assert.strictEqual(r.statusCode, 200);
  assert.ok(J(r).ownerKey);
  assert.strictEqual((await get({ email: ME })).statusCode, 403);
});

test("an expired or bad Google token on a save is just 'no proof': unclaimed profiles still save (nobody is locked out)", async () => {
  await post({ email: ME, profile: { name: "Old" } });
  const r = await post({ email: ME, profile: { name: "Old2" }, idToken: "expired-token" });
  assert.strictEqual(r.statusCode, 200);
  assert.ok(!J(r).ownerKey);
});

test("an unclaimed (pre-Google) profile still restores by email alone, as documented", async () => {
  await post({ email: ME, profile: { name: "Legacy" } });
  const r = await get({ email: ME });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(J(r).profile.name, "Legacy");
});

test("a Google token for a different email still fails closed on read", async () => {
  await post({ email: ME, profile: { name: "Mum" } });
  assert.strictEqual((await get({ email: ME, idToken: "good:" + EVIL })).statusCode, 401);
});

test("the stored owner key is never part of the profile body returned", async () => {
  await post({ email: ME, profile: { name: "Mum" } });
  const key = J(await get({ email: ME, idToken: "good:" + ME })).ownerKey;
  const r = J(await get({ email: ME }, { "x-vaara-key": key }));
  assert.ok(!("ownerKey" in r.profile));
});

// ---- restore links ----
test("ATTACK: nobody can mint a restore link for someone else's email", async () => {
  await post({ email: ME, profile: { name: "Mum" } });
  assert.strictEqual((await rpost({ email: ME })).statusCode, 401);
  assert.strictEqual((await rpost({ email: ME }, { "x-vaara-key": "guess" })).statusCode, 401);
  assert.strictEqual((await rpost({ email: ME, idToken: "good:" + EVIL })).statusCode, 401);
});

test("the owner can mint a restore link, and that link opens a claimed profile on a new device", async () => {
  await post({ email: ME, profile: { name: "Mum", diet: "jain" } });
  const key = J(await get({ email: ME, idToken: "good:" + ME })).ownerKey;
  const made = await rpost({ email: ME }, { "x-vaara-key": key });
  assert.strictEqual(made.statusCode, 200);
  const token = J(made).token;
  const resolved = J(await rget({ token }));
  assert.strictEqual(resolved.email, ME);
  const opened = await get({ email: ME, rt: token }); // no key on the new device, only the link
  assert.strictEqual(opened.statusCode, 200);
  assert.strictEqual(J(opened).profile.diet, "jain");
  assert.ok(J(opened).ownerKey); // so the new device can keep saving
  assert.strictEqual((await get({ email: ME, rt: "0".repeat(32) })).statusCode, 403); // a made-up link opens nothing
});

test("a restore link for one email can't open a different email's profile", async () => {
  await post({ email: ME, profile: { name: "Mum" } });
  await post({ email: EVIL, profile: { name: "Evil" }, idToken: "good:" + EVIL });
  const eKey = J(await get({ email: EVIL, idToken: "good:" + EVIL })).ownerKey;
  const token = J(await rpost({ email: EVIL }, { "x-vaara-key": eKey })).token;
  await get({ email: ME, idToken: "good:" + ME }); // claim Mum
  assert.strictEqual((await get({ email: ME, rt: token })).statusCode, 403);
});
