// The one-off "December dates changed" message: only Brahmakamala's followers, each with their own dates,
// dry run by default, sending needs the exact confirm number, nobody gets it twice.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");

const fakeStores = {};
function fakeGetStore({ name }) {
  if (!fakeStores[name]) fakeStores[name] = {};
  const data = fakeStores[name];
  return {
    async get(key) { return data[key] !== undefined ? JSON.parse(JSON.stringify(data[key])) : null; },
    async setJSON(key, value) { data[key] = JSON.parse(JSON.stringify(value)); },
    async delete(key) { delete data[key]; },
    async list() { return { blobs: Object.keys(data).map(key => ({ key })) }; },
  };
}
const pushed = [];
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "@netlify/blobs") return { getStore: fakeGetStore };
  if (id === "web-push") return { setVapidDetails() {}, async sendNotification(sub, payload) { if (sub.endpoint === "gone") { const e = new Error("gone"); e.statusCode = 410; throw e; } pushed.push({ sub, payload: JSON.parse(payload) }); } };
  return originalRequire.apply(this, arguments);
};
const bc = require("../netlify/functions/parent-broadcast.js");
Module.prototype.require = originalRequire;

process.env.ADMIN_KEY = "k"; process.env.VAPID_PUBLIC_KEY = "p"; process.env.VAPID_PRIVATE_KEY = "s";
const call = (q) => bc.handler({ httpMethod: "GET", queryStringParameters: Object.assign({ key: "k" }, q) });

function setup() {
  pushed.length = 0;
  fakeStores["vaara-meal-rotas"] = { kvhgc967: { school: "Brahmakamala", days: [
    { date: "2026-12-16", child: "Anagha" }, { date: "2026-12-21", child: "Farah" }, { date: "2026-12-22", child: "Anika" }, { date: "2026-11-06", child: "Annokhi" } ] } };
  fakeStores["vaara-parent-reminders"] = {
    a: { classes: { kvhgc967: ["Anagha"] } },                                   // one child
    b: { classes: { kvhgc967: ["Farah", "Anika"] } },                            // two children in the class
    c: { classes: { kvhgc967: ["Annokhi"] } },                                   // has no December date now
    d: { classes: { "4y97jjqg": ["Pranit"] } },                                  // the other class: never gets it
    e: { rotaId: "kvhgc967", children: ["Anagha"] },                             // older record shape
    f: { classes: { kvhgc967: ["Anagha"], "4y97jjqg": ["Pranit"] } },            // follows both: gets it for Anagha only
    g: { classes: { kvhgc967: ["Anagha"] } },                                    // subscription is gone
  };
  const sub = k => ({ subscription: { endpoint: k } });
  fakeStores["vaara-push-subscriptions"] = { a: sub("a"), b: sub("b"), c: sub("c"), d: sub("d"), e: sub("e"), f: sub("f"), g: sub("gone") };
  fakeStores["vaara-parent-broadcasts"] = {};
}

test("wrong or missing key is refused", async () => {
  setup();
  assert.strictEqual((await bc.handler({ httpMethod: "GET", queryStringParameters: {} })).statusCode, 401);
  assert.strictEqual((await call({ key: "nope" })).statusCode, 401);
});

test("the dry run lists each phone's own message and sends nothing", async () => {
  setup();
  const r = await call({});
  assert.strictEqual(r.statusCode, 200);
  assert.match(r.body, /DRY RUN\. Nothing has been sent\./);
  assert.match(r.body, /Anagha's December date is Wed 16 Dec\. Tap to check\./);
  assert.match(r.body, /Farah: Mon 21 Dec\. Anika: Tue 22 Dec\. Tap to check\./);
  assert.match(r.body, /Annokhi has no December date now\. Tap to check\./);
  assert.match(r.body, /Would send to 6 phones/, "a, b, c, e, f, g; d follows only the other class");
  assert.ok(!/[–—]/.test(r.body), "no dashes");
  assert.strictEqual(pushed.length, 0);
});

test("sending needs the exact confirm number, goes only to Brahmakamala followers, and never twice", async () => {
  setup();
  assert.strictEqual((await call({ send: "1" })).statusCode, 400, "no confirm: refused");
  assert.strictEqual((await call({ send: "1", confirm: "99" })).statusCode, 400, "wrong number: refused");
  assert.strictEqual(pushed.length, 0);
  const r = await call({ send: "1", confirm: "6" });
  assert.deepStrictEqual(JSON.parse(r.body), { sent: 5, failed: 1 }, "g's subscription is dead: counted as failed, the rest still go");
  assert.strictEqual(fakeStores["vaara-push-subscriptions"].g, undefined, "and the dead subscription is cleaned up");
  assert.deepStrictEqual(pushed.map(p => p.sub.endpoint).sort(), ["a", "b", "c", "e", "f"]);
  assert.ok(pushed.every(p => p.payload.title === "December meal dates have changed" && p.payload.url === "https://getvaara.com/brahmakamala"));
  const f = pushed.find(p => p.sub.endpoint === "f").payload.body;
  assert.ok(!/Pranit/.test(f), "a phone that follows both classes only hears about Brahmakamala's child");
  // opening the link again sends nothing more
  pushed.length = 0;
  const again = await call({});
  assert.match(again.body, /Would send to 0 phones/);
  const second = await call({ send: "1", confirm: "0" });
  assert.deepStrictEqual(JSON.parse(second.body), { sent: 0, failed: 0 });
  assert.strictEqual(pushed.length, 0);
});


test("test mode reaches exactly one phone, is labelled TEST, and does not use up the real send", async () => {
  setup();
  assert.strictEqual((await call({ test: "1" })).statusCode, 400, "no id: refused");
  assert.strictEqual((await call({ test: "1", only: "a" })).statusCode, 400, "too short: refused");
  assert.strictEqual(pushed.length, 0);
  fakeStores["vaara-parent-reminders"]["anon-abc123"] = { classes: { kvhgc967: ["Anagha"] } };
  fakeStores["vaara-push-subscriptions"]["anon-abc123"] = { subscription: { endpoint: "me" } };
  fakeStores["vaara-parent-reminders"]["anon-zzabc123"] = { classes: { kvhgc967: ["Farah"] } };
  fakeStores["vaara-push-subscriptions"]["anon-zzabc123"] = { subscription: { endpoint: "other" } };
  assert.strictEqual((await call({ test: "1", only: "abc123" })).statusCode, 400, "matches two: refused");
  assert.strictEqual(pushed.length, 0);
  const r = await call({ test: "1", only: "zzabc123".slice(-6) === "abc123" ? "nzabc123" : "x" });
  assert.strictEqual(r.statusCode, 400);
  delete fakeStores["vaara-parent-reminders"]["anon-zzabc123"];
  const ok = await call({ test: "1", only: "abc123" });
  assert.strictEqual(ok.statusCode, 200);
  assert.strictEqual(pushed.length, 1);
  assert.strictEqual(pushed[0].sub.endpoint, "me");
  assert.match(pushed[0].payload.title, /^TEST: /);
  const dry = await call({});
  assert.match(dry.body, /Anagha's December date is Wed 16 Dec\..*id abc123/);
  assert.ok(!Object.keys(fakeStores["vaara-parent-broadcasts"]).length, "nothing recorded");
});
