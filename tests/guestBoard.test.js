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

const post = (b, headers) => gb.handler({ httpMethod: "POST", headers: headers || {}, body: JSON.stringify(b) });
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
  const hostKey = json(await post({ action: "restoreBoard", id: "abcd1234", title: "T" })).hostKey;
  assert.strictEqual((await post({ action: "rsvp", id: "abcd1234", name: "Z", response: "yes", count: 2 })).statusCode, 200);
  const closed = json(await post({ action: "setClosed", id: "abcd1234", closed: true, hostKey }));
  assert.strictEqual(closed.closed, true);
  const blocked = await post({ action: "rsvp", id: "abcd1234", name: "Y", response: "yes", count: 1 });
  assert.strictEqual(blocked.statusCode, 403);
  const still = json(await get("abcd1234"));
  assert.strictEqual(still.guests.length, 1); // Z is still there, Y was not added
  await post({ action: "setClosed", id: "abcd1234", closed: false, hostKey });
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
  const hostKey = json(await post({ action: "restoreBoard", id: "abcd1234", title: "T", guests: [{ name: "A", status: "Confirmed", count: 1 }, { name: "B", status: "Confirmed", count: 1 }, { name: "C", status: "Confirmed", count: 1 }] })).hostKey;
  // page thought B was at index 0, but A is there now: B must still be the one removed
  const r = await post({ action: "removeGuest", id: "abcd1234", index: 0, name: "B" });
  assert.deepStrictEqual(json(r).guests.map((g) => g.name), ["A", "C"]);
  assert.strictEqual((await post({ action: "removeGuest", id: "abcd1234", index: 0, name: "ghost" })).statusCode, 404);
  await post({ action: "setClosed", id: "abcd1234", closed: true, hostKey });
  assert.strictEqual((await post({ action: "removeGuest", id: "abcd1234", index: 0, name: "A" })).statusCode, 403);
  assert.strictEqual(json(await get("abcd1234")).guests.length, 2);
});

// ---- host key: only the person who made the board can run it ----

test("create hands the host a key once, and no board response ever carries it", async () => {
  const made = json(await post({ action: "create", title: "Party" }));
  assert.ok(made.id && made.hostKey && made.hostKey.length >= 32);
  const read = json(await get(made.id));
  assert.strictEqual(read.hostKey, undefined);
  const rsvp = json(await post({ action: "rsvp", id: made.id, name: "Guest", response: "yes", count: 2 }));
  assert.strictEqual(rsvp.hostKey, undefined);
});

test("ATTACK: a guest holding only the public link can't close, delete, add, retitle dishes or set status", async () => {
  const { id, hostKey } = json(await post({ action: "create", title: "Party", guests: ["Zed"] }));
  for (const act of [
    { action: "setClosed", id, closed: true },
    { action: "deleteBoard", id },
    { action: "addGuest", id, name: "Sneaky" },
    { action: "setHostDishes", id, dishes: ["Spam"] },
    { action: "updateStatus", id, index: 0, status: "Confirmed" },
  ]) {
    assert.strictEqual((await post(act)).statusCode, 403, act.action + " must be host-only");
    assert.strictEqual((await post({ ...act, hostKey: "wrong" + hostKey })).statusCode, 403, act.action + " with a wrong key");
  }
  const still = json(await get(id));
  assert.strictEqual(still.closed, undefined);
  assert.strictEqual(still.guests.length, 1);
  assert.strictEqual(still.hostDishes, undefined);
});

test("the host, with the key, can run the board (body or x-host-key header)", async () => {
  const { id, hostKey } = json(await post({ action: "create", title: "Party" }));
  assert.strictEqual((await post({ action: "setHostDishes", id, dishes: ["Dal"], hostKey })).statusCode, 200);
  assert.strictEqual((await post({ action: "setClosed", id, closed: true }, { "x-host-key": hostKey })).statusCode, 200);
  assert.strictEqual((await post({ action: "deleteBoard", id, hostKey })).statusCode, 200);
  assert.strictEqual((await get(id)).statusCode, 404);
});

test("a board made before host keys existed keeps working for its host (no key to check)", async () => {
  data.set("oldboard1", JSON.stringify({ title: "Old", guests: [], createdAt: 1 }));
  assert.strictEqual((await post({ action: "setClosed", id: "oldboard1", closed: true })).statusCode, 200);
});

test("guests can still remove a row from the public list (group-trust, by design)", async () => {
  const { id } = json(await post({ action: "create", title: "P", guests: ["A", "B"] }));
  const r = await post({ action: "removeGuest", id, index: 0, name: "A" });
  assert.strictEqual(r.statusCode, 200);
  assert.deepStrictEqual(json(r).guests.map((g) => g.name), ["B"]);
});
