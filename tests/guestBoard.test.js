// Guest board backend: restore under a chosen id, close/reopen, and the one-time
// self-restore of the Trupti board. The blob store is an in-memory fake, so this
// proves the function's logic, NOT that Netlify Blobs behaves the same live.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("node:module");

const data = new Map();
const fakeStore = {
  async get(key, opts) {
    if (!data.has(key)) return null;
    const v = data.get(key);
    return opts && opts.type === "json" ? JSON.parse(v) : v;
  },
  async set(key, v) { data.set(key, String(v)); },
  async setJSON(key, v) { data.set(key, JSON.stringify(v)); },
  async delete(key) { data.delete(key); },
};
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "@netlify/blobs") return { getStore: () => fakeStore };
  return realLoad.call(this, request, ...rest);
};
const gb = require("../netlify/functions/guest-board.js");
test.after(() => { Module._load = realLoad; });
test.beforeEach(() => data.clear());

const post = (b) => gb.handler({ httpMethod: "POST", body: JSON.stringify(b) });
const get = (id) => gb.handler({ httpMethod: "GET", queryStringParameters: { id } });
const json = (r) => JSON.parse(r.body);

test("restoreBoard recreates a board under the exact id asked for", async () => {
  const r = await post({ action: "restoreBoard", id: "abcd1234", title: "Test", guests: [{ name: "A", status: "Confirmed", count: 3, dish: "Rice" }] });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(json(r).id, "abcd1234");
  const b = json(await get("abcd1234"));
  assert.strictEqual(b.title, "Test");
  assert.deepStrictEqual(b.guests[0], { name: "A", status: "Confirmed", count: 3, dish: "Rice" });
});

test("restoreBoard never overwrites a board that exists, and rejects bad ids", async () => {
  await post({ action: "restoreBoard", id: "abcd1234", title: "First" });
  const again = await post({ action: "restoreBoard", id: "abcd1234", title: "Second" });
  assert.strictEqual(again.statusCode, 409);
  assert.strictEqual(json(await get("abcd1234")).title, "First");
  assert.strictEqual((await post({ action: "restoreBoard", id: "BAD ID!", title: "x" })).statusCode, 400);
});

test("closing a board blocks new replies but keeps the data readable; reopen undoes it", async () => {
  await post({ action: "restoreBoard", id: "abcd1234", title: "T" });
  assert.strictEqual((await post({ action: "rsvp", id: "abcd1234", name: "Z", response: "yes", count: 2 })).statusCode, 200);
  const closed = json(await post({ action: "setClosed", id: "abcd1234", closed: true }));
  assert.strictEqual(closed.closed, true);
  const blocked = await post({ action: "rsvp", id: "abcd1234", name: "Y", response: "yes", count: 1 });
  assert.strictEqual(blocked.statusCode, 403);
  const still = json(await get("abcd1234"));
  assert.strictEqual(still.guests.length, 1); // Z is still there, Y was not added
  await post({ action: "setClosed", id: "abcd1234", closed: false });
  assert.strictEqual((await post({ action: "rsvp", id: "abcd1234", name: "Y", response: "no" })).statusCode, 200);
});

test("the lost Trupti board comes back once under qpvrhbjf with all five replies", async () => {
  const b = json(await get("qpvrhbjf"));
  assert.strictEqual(b.hostDishes.length, 3);
  assert.strictEqual(b.guests.length, 5);
  assert.strictEqual(b.guests.filter((g) => g.status === "Confirmed").reduce((s, g) => s + g.count, 0), 16);
  assert.strictEqual(b.guests.find((g) => g.name.startsWith("Subha")).dish, "Paneer sabji");
  assert.strictEqual(b.guests.find((g) => g.name.startsWith("Sriram")).status, "Not Attending");
});

test("after the Trupti board is restored, a deliberate delete stays deleted", async () => {
  await get("qpvrhbjf");
  await post({ action: "deleteBoard", id: "qpvrhbjf" });
  assert.strictEqual((await get("qpvrhbjf")).statusCode, 404);
});

test("an unrelated missing id is still a 404, not an auto-created board", async () => {
  assert.strictEqual((await get("zzzzzzzz")).statusCode, 404);
});

test("removeGuest takes out the named guest even if the list shifted, and is blocked while closed", async () => {
  await post({ action: "restoreBoard", id: "abcd1234", title: "T", guests: [{ name: "A", status: "Confirmed", count: 1 }, { name: "B", status: "Confirmed", count: 1 }, { name: "C", status: "Confirmed", count: 1 }] });
  // page thought B was at index 0, but A is there now: B must still be the one removed
  const r = await post({ action: "removeGuest", id: "abcd1234", index: 0, name: "B" });
  assert.deepStrictEqual(json(r).guests.map((g) => g.name), ["A", "C"]);
  assert.strictEqual((await post({ action: "removeGuest", id: "abcd1234", index: 0, name: "ghost" })).statusCode, 404);
  await post({ action: "setClosed", id: "abcd1234", closed: true });
  assert.strictEqual((await post({ action: "removeGuest", id: "abcd1234", index: 0, name: "A" })).statusCode, 403);
  assert.strictEqual(json(await get("abcd1234")).guests.length, 2);
});
