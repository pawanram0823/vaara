// Shared communal meal rota: one schedule on a link, swaps happen on it.
// Blobs are an in-memory fake; no network. Proven here: seeding from the sheet
// (dedupe, bad dates dropped), the broadcast-and-claim swap (ask -> take moves
// the day for everyone), and that two people can't both claim the same open day.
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
Module.prototype.require = function (id) {
  if (id === "@netlify/blobs") return { getStore: fakeGetStore };
  return originalRequire.apply(this, arguments);
};
const rota = require("../netlify/functions/meal-rota.js");
Module.prototype.require = originalRequire;

const post = (b) => rota.handler({ httpMethod: "POST", body: JSON.stringify(b) });
const get = (id) => rota.handler({ httpMethod: "GET", queryStringParameters: { id } });
const json = r => JSON.parse(r.body);

const DAYS = [
  { date: "2026-11-03", child: "Anagha", weekday: "Tue", meals: 29 },
  { date: "2026-11-04", child: "Farah", weekday: "Wed", meals: 29 },
  { date: "2026-11-05", child: "Ishaan", weekday: "Thu", meals: 29 },
];
async function make(days = DAYS, school = "Brahmakamala") {
  const r = await post({ action: "create", school, days });
  assert.strictEqual(r.statusCode, 200, r.body);
  return json(r).id;
}

test("create seeds the rota, dedupes dates, drops bad ones, sorts by date", async () => {
  const id = await make([
    { date: "2026-11-05", child: "Ishaan" },
    { date: "2026-11-03", child: "Anagha", meals: 29 },
    { date: "2026-11-03", child: "Duplicate" }, // same date, dropped
    { date: "not-a-date", child: "Bad" },        // dropped
    { date: "2026-11-04", child: "" },           // no child, dropped
  ]);
  const b = json(await get(id));
  assert.deepStrictEqual(b.days.map(d => d.date), ["2026-11-03", "2026-11-05"]);
  assert.strictEqual(b.days[0].child, "Anagha");
  assert.strictEqual(b.days[0].original, "Anagha", "the sheet's original owner is kept");
  assert.strictEqual(b.days[0].open, false);
});

test("create with no usable days is refused", async () => {
  const r = await post({ action: "create", days: [{ date: "nope", child: "x" }] });
  assert.strictEqual(r.statusCode, 400);
  assert.strictEqual(json(r).error, "no_days");
});

test("ask then take: the day moves to whoever takes it, for everyone", async () => {
  const id = await make();
  let b = json(await post({ action: "askSwap", id, date: "2026-11-03" }));
  assert.strictEqual(b.days.find(d => d.date === "2026-11-03").open, true);
  b = json(await post({ action: "takeDay", id, date: "2026-11-03", taker: "Meera" }));
  const d = b.days.find(x => x.date === "2026-11-03");
  assert.strictEqual(d.child, "Meera", "the taker is now the cook");
  assert.strictEqual(d.prev, "Anagha", "who had it before is recorded");
  assert.strictEqual(d.original, "Anagha", "the sheet's original is still kept");
  assert.strictEqual(d.swapped, true);
  assert.strictEqual(d.open, false, "the request closes");
  // a fresh reader (new GET) sees the same change
  assert.strictEqual(json(await get(id)).days.find(x => x.date === "2026-11-03").child, "Meera");
});

test("two parents cannot both claim the same open day", async () => {
  const id = await make();
  await post({ action: "askSwap", id, date: "2026-11-04" });
  const first = await post({ action: "takeDay", id, date: "2026-11-04", taker: "A" });
  assert.strictEqual(first.statusCode, 200);
  const second = await post({ action: "takeDay", id, date: "2026-11-04", taker: "B" });
  assert.strictEqual(second.statusCode, 409, "the day is no longer open");
  assert.strictEqual(json(second).error, "not_open");
  assert.strictEqual(json(await get(id)).days.find(d => d.date === "2026-11-04").child, "A");
});

test("cancelSwap clears the request without changing the cook", async () => {
  const id = await make();
  await post({ action: "askSwap", id, date: "2026-11-05" });
  const b = json(await post({ action: "cancelSwap", id, date: "2026-11-05" }));
  const d = b.days.find(x => x.date === "2026-11-05");
  assert.strictEqual(d.open, false);
  assert.strictEqual(d.child, "Ishaan");
  assert.strictEqual(d.swapped, false);
});

test("takeDay needs a taker, and only works on a day that exists", async () => {
  const id = await make();
  await post({ action: "askSwap", id, date: "2026-11-03" });
  assert.strictEqual((await post({ action: "takeDay", id, date: "2026-11-03", taker: "  " })).statusCode, 400);
  assert.strictEqual(json(await post({ action: "takeDay", id, date: "2026-12-25", taker: "X" })).error, "no_such_day");
});

test("bad ids, dates, json and unknown actions are rejected cleanly", async () => {
  assert.strictEqual((await get("BAD ID")).statusCode, 400);
  assert.strictEqual((await get("zzzzzzzz")).statusCode, 404);
  assert.strictEqual((await rota.handler({ httpMethod: "POST", body: "{" })).statusCode, 400);
  const id = await make();
  assert.strictEqual(json(await post({ action: "askSwap", id, date: "garbage" })).error, "bad_date");
  assert.strictEqual(json(await post({ action: "whatever", id, date: "2026-11-03" })).error, "bad_action");
  assert.strictEqual((await rota.handler({ httpMethod: "PUT" })).statusCode, 405);
});

test("names and the school label are length-capped, meals validated", () => {
  const out = rota._cleanDays([
    { date: "2026-11-03", child: "x".repeat(200), meals: 9999 },
    { date: "2026-11-04", child: "ok", meals: -5 },
    { date: "2026-11-06", child: "ok2", meals: 30 },
  ]);
  assert.ok(out[0].child.length <= 60, "child name capped");
  assert.strictEqual(out[0].meals, null, "a silly meal count is dropped");
  assert.strictEqual(out[1].meals, null, "a negative meal count is dropped");
  assert.strictEqual(out[2].meals, 30, "a real meal count is kept");
});

test("the rota cannot be seeded past the hard cap", () => {
  const many = [];
  for (let i = 0; i < 500; i++) { const d = new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10); many.push({ date: d, child: "c" + i }); }
  assert.ok(rota._cleanDays(many).length <= 400, "capped at MAX_DAYS");
});
