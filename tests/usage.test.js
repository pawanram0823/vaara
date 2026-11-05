// Read-only usage numbers for the meal planner and the family calendar. Blobs are an in-memory fake.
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
  };
}
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) { return id === "@netlify/blobs" ? { getStore: fakeGetStore } : originalRequire.apply(this, arguments); };
const usage = require("../netlify/functions/usage.js");
Module.prototype.require = originalRequire;

const H = { origin: "https://getvaara.com" };
const tap = (name, device, headers = H) => usage.handler({ httpMethod: "POST", headers, body: JSON.stringify({ name, device }) });
const read = (q) => usage.handler({ httpMethod: "GET", queryStringParameters: q });
const json = r => JSON.parse(r.body);

test("family calendar: taps are logged with time and action, shown per person, never with a device id", async () => {
  await tap("calendar_open", "aaaa1111zz"); await tap("calendar_add", "aaaa1111zz"); await tap("calendar_open", "bbbb2222zz"); await tap("calendar_voice", "bbbb2222zz");
  const j = json(await read({ product: "calendar", hours: "12" }));
  assert.strictEqual(j.actions.calendar_open, 2); assert.strictEqual(j.peopleWhoDid.calendar_open, 2, "two different phones");
  assert.deepStrictEqual([...new Set(j.events.map(e => e.who))].sort(), ["Person 1", "Person 2"], "each phone gets a private label");
  assert.deepStrictEqual(j.events.map(e => e.action), ["calendar_open", "calendar_add", "calendar_open", "calendar_voice"], "in order");
  assert.ok(!/aaaa1111|bbbb2222/.test(JSON.stringify(j)), "no device id leaves the function");
  const t = (await read({ product: "calendar", hours: "12", format: "text" })).body;
  assert.match(t, /family calendar, last 12 hours/); assert.match(t, /add/); assert.match(t, /voice/);
  assert.ok(!/[–—]/.test(t), "no long dashes");
});

test("family calendar: unknown names and foreign origins are ignored", async () => {
  const before = json(await read({ product: "calendar" })).events.length;
  await tap("not_a_calendar_event", "x1"); await tap("calendar_open", "x1", { origin: "https://evil.example" });
  assert.strictEqual(json(await read({ product: "calendar" })).events.length, before);
  assert.strictEqual((await tap("calendar_open", "x1", { origin: "https://evil.example" })).statusCode, 403);
});

test("meal planner: counts come from the durable event log, the owner is left out, emails never shown", async () => {
  const now = Date.now(), iso = ms => new Date(ms).toISOString(), day = iso(now).slice(0, 10);
  fakeStores["vaara-events"] = fakeStores["vaara-events"] || {};
  fakeStores["vaara-events"]["events-" + day] = [
    { event: "signup", ts: iso(now - 3 * 3600000), email: "parent.one@example.com" },
    { event: "plan_generated", ts: iso(now - 2 * 3600000), email: "parent.one@example.com" },
    { event: "signup", ts: iso(now - 1 * 3600000), email: "parent.two@example.com" },
    { event: "plan_generated", ts: iso(now - 1 * 3600000), email: "pawanram0823@gmail.com" },
    { event: "plan_generated", ts: iso(now - 1 * 3600000), ownerDevice: true },
    { event: "signup", ts: iso(now - 40 * 3600000), email: "old@example.com" },
  ];
  const j = json(await read({ product: "meal", hours: "12" }));
  assert.strictEqual(j.actions.signup, 2); assert.strictEqual(j.peopleWhoDid.signup, 2);
  assert.strictEqual(j.actions.plan_generated, 1, "the owner's own events are not counted");
  assert.ok(!/example\.com|pawanram|@/.test(JSON.stringify(j)), "no email ever leaves the function");
  const t = (await read({ product: "meal", hours: "12", format: "text" })).body;
  assert.match(t, /meal planner, last 12 hours/); assert.match(t, /signup: 2 \(2 people\)/); assert.match(t, /Person 1/);
  assert.ok(!/@|example/.test(t));
});

test("usage: a missing or wrong product gets a plain error, not a crash", async () => {
  const r = await read({ product: "nope" });
  assert.strictEqual(r.statusCode, 400);
});
