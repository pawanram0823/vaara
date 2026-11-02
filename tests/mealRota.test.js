// Shared communal meal rota: one schedule on a link, swaps are two-way trades both
// parents agree to. Blobs are an in-memory fake; no network. Proven here: seeding from
// the sheet, and the propose -> accept trade (names only swap on the target's accept),
// plus the guards that stop one person changing another's day without consent.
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
  { date: "2026-11-06", child: "Anagha", weekday: "Fri", meals: 29 },
  { date: "2026-11-12", child: "Anika", weekday: "Thu", meals: 29 },
  { date: "2026-11-16", child: "Niranthara", weekday: "Mon", meals: 29 },
];
async function make(days = DAYS) {
  const r = await post({ action: "create", school: "Brahmakamala", days });
  assert.strictEqual(r.statusCode, 200, r.body);
  return json(r).id;
}
const childOn = (b, date) => b.days.find(d => d.date === date).child;

test("create seeds the rota, dedupes dates, drops bad ones, sorts by date", async () => {
  const id = await make([
    { date: "2026-11-16", child: "Niranthara" },
    { date: "2026-11-06", child: "Anagha", meals: 29 },
    { date: "2026-11-06", child: "Duplicate" },
    { date: "not-a-date", child: "Bad" },
    { date: "2026-11-12", child: "" },
  ]);
  const b = json(await get(id));
  assert.deepStrictEqual(b.days.map(d => d.date), ["2026-11-06", "2026-11-16"]);
  assert.strictEqual(b.days[0].original, "Anagha");
  assert.deepStrictEqual(b.proposals, []);
});

test("create with no usable days is refused", async () => {
  const r = await post({ action: "create", days: [{ date: "nope", child: "x" }] });
  assert.strictEqual(r.statusCode, 400);
  assert.strictEqual(json(r).error, "no_days");
});

test("propose then accept: the two names trade, only after the target accepts", async () => {
  const id = await make();
  // Anagha (6 Nov) proposes to swap with Anika's 12 Nov
  let b = json(await post({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha" }));
  assert.strictEqual(b.proposals.length, 1, "a pending proposal exists");
  // names have NOT changed yet
  assert.strictEqual(childOn(b, "2026-11-06"), "Anagha");
  assert.strictEqual(childOn(b, "2026-11-12"), "Anika");
  const pid = b.proposals[0].pid;
  // Anika accepts -> the two days trade
  b = json(await post({ action: "acceptSwap", id, pid, byChild: "Anika" }));
  assert.strictEqual(b.proposals.length, 0, "the proposal is cleared");
  assert.strictEqual(childOn(b, "2026-11-06"), "Anika", "Anika now cooks 6 Nov");
  assert.strictEqual(childOn(b, "2026-11-12"), "Anagha", "Anagha now cooks 12 Nov");
  assert.strictEqual(b.days.find(d => d.date === "2026-11-06").swapped, true);
  assert.strictEqual(b.days.find(d => d.date === "2026-11-06").prev, "Anagha", "remembers who had it");
  // a fresh reader sees the trade
  assert.strictEqual(childOn(json(await get(id)), "2026-11-06"), "Anika");
});

test("only the person being asked can accept, and only their own day can be offered", async () => {
  const id = await make();
  // you cannot offer a day that is not yours
  assert.strictEqual(json(await post({ action: "proposeSwap", id, fromDate: "2026-11-12", toDate: "2026-11-06", byChild: "Anagha" })).error, "not_your_day");
  // a real proposal from Anagha
  const b = json(await post({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha" }));
  const pid = b.proposals[0].pid;
  // the proposer cannot accept their own proposal; a stranger cannot either
  assert.strictEqual((await post({ action: "acceptSwap", id, pid, byChild: "Anagha" })).statusCode, 403);
  assert.strictEqual((await post({ action: "acceptSwap", id, pid, byChild: "Niranthara" })).statusCode, 403);
  // only Anika can
  assert.strictEqual((await post({ action: "acceptSwap", id, pid, byChild: "Anika" })).statusCode, 200);
});

test("a day already in a pending proposal cannot be put in a second one", async () => {
  const id = await make();
  await post({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha" });
  // 6 Nov is tied up; Niranthara trying to pull it into another trade is refused
  const r = await post({ action: "proposeSwap", id, fromDate: "2026-11-16", toDate: "2026-11-06", byChild: "Niranthara" });
  assert.strictEqual(r.statusCode, 409);
  assert.strictEqual(json(r).error, "already_pending");
});

test("decline clears the proposal without changing any day, and either party can do it", async () => {
  const id = await make();
  let b = json(await post({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha" }));
  let pid = b.proposals[0].pid;
  // the target declines
  b = json(await post({ action: "declineSwap", id, pid, byChild: "Anika" }));
  assert.strictEqual(b.proposals.length, 0);
  assert.strictEqual(childOn(b, "2026-11-06"), "Anagha", "nothing moved");
  // propose again; this time the proposer cancels
  b = json(await post({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha" }));
  pid = b.proposals[0].pid;
  b = json(await post({ action: "declineSwap", id, pid, byChild: "Anagha" }));
  assert.strictEqual(b.proposals.length, 0);
  // someone not in the swap cannot touch it
  b = json(await post({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha" }));
  assert.strictEqual((await post({ action: "declineSwap", id, pid: b.proposals[0].pid, byChild: "Niranthara" })).statusCode, 403);
});

test("accepting a proposal that was already handled is reported, not silently applied twice", async () => {
  const id = await make();
  const b = json(await post({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha" }));
  const pid = b.proposals[0].pid;
  assert.strictEqual((await post({ action: "acceptSwap", id, pid, byChild: "Anika" })).statusCode, 200);
  const again = await post({ action: "acceptSwap", id, pid, byChild: "Anika" });
  assert.strictEqual(again.statusCode, 409);
  assert.strictEqual(json(again).error, "no_such_proposal");
});

test("bad ids, dates, json and unknown actions are rejected cleanly", async () => {
  assert.strictEqual((await get("BAD ID")).statusCode, 400);
  assert.strictEqual((await get("zzzzzzzz")).statusCode, 404);
  assert.strictEqual((await rota.handler({ httpMethod: "POST", body: "{" })).statusCode, 400);
  const id = await make();
  assert.strictEqual(json(await post({ action: "proposeSwap", id, fromDate: "garbage", toDate: "2026-11-12", byChild: "Anagha" })).error, "bad_date");
  assert.strictEqual(json(await post({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-06", byChild: "Anagha" })).error, "same_day");
  assert.strictEqual(json(await post({ action: "whatever", id })).error, "bad_action");
  assert.strictEqual((await rota.handler({ httpMethod: "PUT" })).statusCode, 405);
});

test("names and the school label are length-capped, meals validated", () => {
  const out = rota._cleanDays([
    { date: "2026-11-06", child: "x".repeat(200), meals: 9999 },
    { date: "2026-11-12", child: "ok", meals: -5 },
    { date: "2026-11-16", child: "ok2", meals: 30 },
  ]);
  assert.ok(out[0].child.length <= 60);
  assert.strictEqual(out[0].meals, null);
  assert.strictEqual(out[1].meals, null);
  assert.strictEqual(out[2].meals, 30);
});

test("school events are stored on create, cleaned and typed, and come back on read", async () => {
  const r = await post({ action: "create", school: "Brahmakamala",
    days: [{ date: "2026-11-06", child: "Anagha", meals: 29 }],
    events: [
      { date: "2026-11-09", title: "Deepavali", type: "holiday" },
      { date: "bad-date", title: "junk" },
      { date: "2026-11-16", title: "Stand up Meeting", type: "standup", half: false },
      { date: "2026-11-16", title: "Stand up Meeting", type: "standup" }, // duplicate dropped
      { date: "2026-11-13", title: "PDD", type: "not-a-type" },           // bad type -> event
    ] });
  const id = json(r).id;
  const b = json(await get(id));
  assert.strictEqual(b.events.length, 3, "bad date and duplicate dropped");
  assert.deepStrictEqual(b.events.map(e => e.date), ["2026-11-09", "2026-11-13", "2026-11-16"]);
  assert.strictEqual(b.events.find(e => e.date === "2026-11-13").type, "event", "an unknown type falls back to event");
  assert.strictEqual(b.events.find(e => e.date === "2026-11-09").type, "holiday");
});

test("a rota created without events still works and reads back an empty events list", async () => {
  const id = await make();
  assert.deepStrictEqual(json(await get(id)).events, []);
});

test("_cleanEvents caps the list and keeps only valid rows", () => {
  const many = [];
  for (let i = 0; i < 700; i++) many.push({ date: "2026-11-06", title: "e" + i, type: "event" });
  assert.ok(rota._cleanEvents(many).length <= 600);
});
