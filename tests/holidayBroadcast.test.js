// 18 Dec 2026: the holiday-dates message. Admin send reaches both classes once per phone; the keyless test
// reaches only the phone that asks, and only if that phone turned on class reminders.
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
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
  if (id === "web-push") return { setVapidDetails() {}, async sendNotification(sub, payload) { pushed.push({ sub, payload: JSON.parse(payload) }); } };
  return originalRequire.apply(this, arguments);
};
const bc = require("../netlify/functions/parent-broadcast.js");
const selfTest = require("../netlify/functions/holiday-notice-test.js");
const sunday = require("../netlify/functions/holiday-broadcast-sunday.js");
Module.prototype.require = originalRequire;

process.env.ADMIN_KEY = "k"; process.env.VAPID_PUBLIC_KEY = "p"; process.env.VAPID_PRIVATE_KEY = "s";
const call = (q) => bc.handler({ httpMethod: "GET", queryStringParameters: Object.assign({ key: "k", msg: "holidays" }, q) });
const keyOf = ep => "anon-" + crypto.createHash("sha256").update(ep).digest("hex").slice(0, 24);
const EP = "https://push.example/me", OTHER = "https://push.example/other", NOREM = "https://push.example/norem";

function setup() {
  pushed.length = 0;
  fakeStores["vaara-parent-reminders"] = {
    [keyOf(EP)]: { classes: { kvhgc967: ["Anagha"] } },
    [keyOf(OTHER)]: { classes: { "4y97jjqg": ["Pranit"] } },
    both: { classes: { kvhgc967: ["Farah"], "4y97jjqg": ["Varad"] } },
    none: { classes: {} },
  };
  const sub = ep => ({ subscription: { endpoint: ep } });
  fakeStores["vaara-push-subscriptions"] = { [keyOf(EP)]: sub(EP), [keyOf(OTHER)]: sub(OTHER), both: sub("both"), none: sub("none"), [keyOf(NOREM)]: sub(NOREM) };
  fakeStores["vaara-parent-broadcasts"] = {};
  fakeStores["vaara-rate-limits"] = {};
}

test("holidays: dry run shows the exact words, both classes, sends nothing", async () => {
  setup();
  const r = await call({});
  assert.match(r.body, /DRY RUN/);
  assert.match(r.body, /Tue 22 Dec is the last school day, a full day with usual pickup\. Christmas holidays start Wed 23 Dec\. School reopens Mon 4 Jan\./);
  assert.match(r.body, /Would send to 3 phones/);
  assert.ok(!/[\u2013\u2014]/.test(r.body));
  assert.strictEqual(pushed.length, 0);
});

test("holidays: send needs the confirm number, reaches each phone once, never twice", async () => {
  setup();
  assert.strictEqual((await call({ send: "1", confirm: "9" })).statusCode, 400);
  const r = await call({ send: "1", confirm: "3" });
  assert.deepStrictEqual(JSON.parse(r.body), { sent: 3, failed: 0 });
  assert.ok(pushed.every(p => /last school day/.test(p.payload.body) && p.payload.url === "https://getvaara.com/parentplanner"));
  pushed.length = 0;
  assert.deepStrictEqual(JSON.parse((await call({ send: "1", confirm: "0" })).body), { sent: 0, failed: 0 });
  assert.strictEqual(pushed.length, 0);
});

test("keyless test reaches only the asking phone, marked TEST, records nothing", async () => {
  setup();
  const r = await selfTest.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ endpoint: EP }) });
  assert.strictEqual(r.statusCode, 200, r.body);
  assert.strictEqual(pushed.length, 1);
  assert.strictEqual(pushed[0].sub.endpoint, EP);
  assert.match(pushed[0].payload.title, /^TEST: /);
  assert.ok(!Object.keys(fakeStores["vaara-parent-broadcasts"]).length);
});

test("keyless test refuses phones without reminders, unknown phones and GET", async () => {
  setup();
  assert.strictEqual((await selfTest.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ endpoint: NOREM }) })).statusCode, 404);
  assert.strictEqual((await selfTest.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ endpoint: "https://push.example/stranger" }) })).statusCode, 404);
  assert.strictEqual((await selfTest.handler({ httpMethod: "GET", headers: {} })).statusCode, 405);
  assert.strictEqual(pushed.length, 0);
});

test("Sunday 7 PM run: nothing outside that evening, then every opted-in phone once, never twice", async () => {
  setup();
  const realNow = Date.now;
  try {
    Date.now = () => Date.parse("2026-12-20T18:30:00+05:30");
    await sunday.handler({});
    assert.strictEqual(pushed.length, 0, "too early");
    Date.now = () => Date.parse("2026-12-21T19:00:00+05:30");
    await sunday.handler({});
    assert.strictEqual(pushed.length, 0, "a day late");
    Date.now = () => Date.parse("2026-12-20T19:00:20+05:30");
    const r = await sunday.handler({});
    assert.deepStrictEqual(JSON.parse(r.body), { sent: 3, failed: 0 });
    assert.ok(pushed.every(p => p.payload.title === "School update: last day and holidays"));
    pushed.length = 0;
    Date.now = () => Date.parse("2026-12-20T20:00:20+05:30");
    assert.deepStrictEqual(JSON.parse((await sunday.handler({})).body), { sent: 0, failed: 0 }, "the 8 PM retry sends nothing new");
    assert.strictEqual(pushed.length, 0);
  } finally { Date.now = realNow; }
});
