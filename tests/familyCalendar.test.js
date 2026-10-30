// Family calendar function: storage, sharing link, and what a caller cannot do.
// Blobs are an in-memory fake; no network.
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
const { handler } = require("../netlify/functions/family-calendar.js");
Module.prototype.require = originalRequire;

const H = { origin: "https://getvaara.com" };
const post = (b, headers = H) => handler({ httpMethod: "POST", headers, body: JSON.stringify(b) });
const get = (id, headers = H) => handler({ httpMethod: "GET", headers, queryStringParameters: { id } });
const json = r => JSON.parse(r.body);

async function fresh() {
  const r = await post({ action: "create", names: { p1: "Pawan", p2: "Vidya" }, child: "Anagha" });
  return json(r).id;
}
const PTM = { kind: "school", title: "PTM", date: "2026-10-30", start: "16:00", end: "17:00", needsParent: true };

test("refuses a caller from another origin and accepts the site and localhost", async () => {
  assert.strictEqual((await post({ action: "create" }, { origin: "https://evil.example.com" })).statusCode, 403);
  assert.strictEqual((await post({ action: "create" }, {})).statusCode, 403, "no origin at all is refused too");
  assert.strictEqual((await post({ action: "create" }, { origin: "https://vaaram.netlify.app" })).statusCode, 200);
  assert.strictEqual((await post({ action: "create" }, { origin: "http://localhost:8888" })).statusCode, 200);
  assert.strictEqual((await get("zzzzzzzzzzzz", { referer: "https://getvaara.com/calendar.html" })).statusCode, 404, "a same site page sends a referer, not an origin");
});

test("create gives a 12 character link id; two calendars never share one", async () => {
  const a = await fresh(), b = await fresh();
  assert.match(a, /^[a-z0-9]{12}$/);
  assert.notStrictEqual(a, b);
  const doc = json(await get(a));
  assert.deepStrictEqual(doc.names, { p1: "Pawan", p2: "Vidya" });
  assert.strictEqual(doc.child, "Anagha");
  assert.deepStrictEqual(doc.events, []);
});

test("names fall back to Parent 1 and Parent 2 and are cleaned", async () => {
  const id = json(await post({ action: "create", names: { p1: "  ", p2: "x".repeat(99) } })).id;
  const doc = json(await get(id));
  assert.strictEqual(doc.names.p1, "Parent 1");
  assert.strictEqual(doc.names.p2.length, 30);
  const r = json(await post({ action: "setNames", id, names: { p1: "Pawan", p2: "Vidya" }, child: "Anagha" }));
  assert.deepStrictEqual(r.names, { p1: "Pawan", p2: "Vidya" });
  assert.strictEqual(r.child, "Anagha");
});

test("a bad or unknown link is a clear error, never data", async () => {
  assert.strictEqual((await get("short")).statusCode, 400);
  assert.strictEqual((await get("../../etc/passwd")).statusCode, 400);
  assert.strictEqual((await get("abcdefghjkmn")).statusCode, 404);
  assert.strictEqual((await post({ action: "addEvents", id: "abcdefghjkmn", events: [] })).statusCode, 404);
  assert.strictEqual((await post({ action: "nope", id: await fresh() })).statusCode, 400);
});

test("addEvents saves valid entries once, counts the rest, and keeps ids", async () => {
  const id = await fresh();
  let r = json(await post({ action: "addEvents", id, events: [PTM, { kind: "bad" }, { kind: "parent", who: "p1", title: "Board meeting", date: "2026-10-30", start: "15:30", end: "16:30" }] }));
  assert.strictEqual(r.added, 2);
  assert.strictEqual(r.skipped, 1);
  assert.strictEqual(r.events.length, 2);
  assert.ok(r.events.every(e => /^[a-z0-9]{6,24}$/.test(e.id)));
  r = json(await post({ action: "addEvents", id, events: [PTM] }));
  assert.strictEqual(r.added, 0, "the same entry twice is kept once");
  assert.strictEqual(json(await get(id)).events.length, 2, "and it was really saved");
  assert.strictEqual((await post({ action: "addEvents", id, events: "nope" })).statusCode, 400);
});

test("updateEvent assigns who goes, and cannot turn a school entry into a parent's", async () => {
  const id = await fresh();
  const ev = json(await post({ action: "addEvents", id, events: [PTM] })).events[0];
  let r = json(await post({ action: "updateEvent", id, eventId: ev.id, patch: { assignee: "p2" } }));
  assert.strictEqual(r.events[0].assignee, "p2");
  assert.strictEqual(r.events[0].id, ev.id);
  r = json(await post({ action: "updateEvent", id, eventId: ev.id, patch: { kind: "parent", who: "p1", assignee: "p1", id: "hijackedid1" } }));
  assert.strictEqual(r.events[0].kind, "school", "kind cannot be patched");
  assert.strictEqual(r.events[0].who, "school");
  assert.strictEqual(r.events[0].id, ev.id);
  r = json(await post({ action: "updateEvent", id, eventId: ev.id, patch: { assignee: null } }));
  assert.strictEqual(r.events[0].assignee, null);
  r = json(await post({ action: "updateEvent", id, eventId: ev.id, patch: { needsParent: false } }));
  assert.strictEqual(r.events[0].needsParent, false);
  assert.strictEqual(r.events[0].assignee, null, "an entry that needs no parent has nobody assigned");
});

test("an invalid edit is refused and leaves the entry untouched", async () => {
  const id = await fresh();
  const ev = json(await post({ action: "addEvents", id, events: [PTM] })).events[0];
  assert.strictEqual((await post({ action: "updateEvent", id, eventId: ev.id, patch: { date: "2026-02-30" } })).statusCode, 400);
  assert.strictEqual((await post({ action: "updateEvent", id, eventId: ev.id, patch: { title: "" } })).statusCode, 400);
  assert.strictEqual((await post({ action: "updateEvent", id, eventId: "nope", patch: {} })).statusCode, 404);
  const doc = json(await get(id));
  assert.strictEqual(doc.events[0].title, "PTM");
  assert.strictEqual(doc.events[0].date, "2026-10-30");
});

test("deleteEvent removes one; clearSchool removes school entries only", async () => {
  const id = await fresh();
  const added = json(await post({ action: "addEvents", id, events: [
    PTM, { kind: "school", title: "Annual day", date: "2026-12-05", needsParent: true },
    { kind: "parent", who: "p2", title: "Trip", date: "2026-11-02", endDate: "2026-11-04" },
  ] })).events;
  let r = json(await post({ action: "deleteEvent", id, eventId: added[1].id }));
  assert.deepStrictEqual(r.events.map(e => e.title), ["PTM", "Trip"]);
  assert.strictEqual((await post({ action: "deleteEvent", id, eventId: added[1].id })).statusCode, 404);
  r = json(await post({ action: "clearSchool", id }));
  assert.deepStrictEqual(r.events.map(e => e.title), ["Trip"]);
});

test("deleteCalendar removes it for good", async () => {
  const id = await fresh();
  assert.deepStrictEqual(json(await post({ action: "deleteCalendar", id })), { deleted: true });
  assert.strictEqual((await get(id)).statusCode, 404);
});

test("responses are never cached", async () => {
  const id = await fresh();
  assert.strictEqual((await get(id)).headers["Cache-Control"], "no-store");
});

test("the Home team: add, rename, archive; duplicates, empty names and the cap are handled", async () => {
  const id = await fresh();
  assert.deepStrictEqual(json(await get(id)).people || [], []);
  let r = json(await post({ action: "addPerson", id, name: "  Nanny  " }));
  assert.strictEqual(r.people.length, 1);
  assert.strictEqual(r.people[0].name, "Nanny");
  assert.match(r.personId, /^h[a-z0-9]{4,11}$/);
  const nanny = r.personId;
  assert.strictEqual(json(await post({ action: "addPerson", id, name: "nanny" })).people.length, 1, "the same name twice is the same person");
  assert.strictEqual((await post({ action: "addPerson", id, name: "   " })).statusCode, 400);
  r = json(await post({ action: "updatePerson", id, personId: nanny, name: "Lakshmi" }));
  assert.strictEqual(r.people[0].name, "Lakshmi");
  r = json(await post({ action: "updatePerson", id, personId: nanny, archived: true }));
  assert.strictEqual(r.people[0].archived, true);
  r = json(await post({ action: "updatePerson", id, personId: nanny, archived: false }));
  assert.strictEqual(r.people[0].archived, undefined);
  assert.strictEqual((await post({ action: "updatePerson", id, personId: "hnobody", name: "x" })).statusCode, 404);
  for (let i = 0; i < 30; i++) await post({ action: "addPerson", id, name: "Person " + i });
  const full = json(await get(id)).people.length;
  assert.strictEqual(full, 25);
  assert.strictEqual((await post({ action: "addPerson", id, name: "One more" })).statusCode, 400);
});

test("a helper can be off, can be assigned, and an unknown helper id is refused", async () => {
  const id = await fresh();
  const nanny = json(await post({ action: "addPerson", id, name: "Nanny" })).personId;
  const ajja = json(await post({ action: "addPerson", id, name: "Ajja" })).personId;
  let r = json(await post({ action: "addEvents", id, events: [
    { kind: "parent", who: nanny, title: "Unwell", date: "2026-10-30", off: true },
    { kind: "parent", who: "hnobody", title: "Ghost", date: "2026-10-30" },
    { kind: "school", title: "Dance class", date: "2026-10-30", start: "16:00", needsParent: true },
  ] }));
  assert.strictEqual(r.added, 2);
  assert.strictEqual(r.skipped, 1);
  const off = r.events.find(e => e.title === "Unwell");
  assert.strictEqual(off.off, true);
  assert.strictEqual(off.who, nanny);
  const dance = r.events.find(e => e.title === "Dance class");
  r = json(await post({ action: "updateEvent", id, eventId: dance.id, patch: { assignee: ajja } }));
  assert.strictEqual(r.events.find(e => e.title === "Dance class").assignee, ajja);
  assert.strictEqual((await post({ action: "updateEvent", id, eventId: dance.id, patch: { assignee: "hnobody" } })).statusCode, 200);
  assert.strictEqual(json(await get(id)).events.find(e => e.title === "Dance class").assignee, null, "an unknown helper id is dropped, not saved");
});

test("a class rule changes every entry with that title, drops their helper, and applies to entries added later", async () => {
  const id = await fresh();
  const ajja = json(await post({ action: "addPerson", id, name: "Thatha" })).personId;
  let r = json(await post({ action: "addEvents", id, events: [
    { kind: "school", title: "Swimming", date: "2026-11-03", start: "17:00", needsParent: true },
    { kind: "school", title: "Swimming", date: "2026-11-10", start: "17:00", needsParent: true },
    { kind: "school", title: "PTM", date: "2026-11-05", needsParent: true },
  ] }));
  const first = r.events.find(e => e.title === "Swimming");
  await post({ action: "updateEvent", id, eventId: first.id, patch: { assignee: ajja } });
  r = json(await post({ action: "setRule", id, title: "swimming ", needsParent: false }));
  assert.strictEqual(r.changed, 2);
  assert.deepStrictEqual(r.events.filter(e => e.title === "Swimming").map(e => [e.needsParent, e.assignee]), [[false, null], [false, null]]);
  assert.strictEqual(r.events.find(e => e.title === "PTM").needsParent, true, "other classes are untouched");
  r = json(await post({ action: "addEvents", id, events: [{ kind: "school", title: "Swimming", date: "2026-11-17", start: "17:00", needsParent: true }] }));
  assert.strictEqual(r.events.find(e => e.date === "2026-11-17").needsParent, false, "a later upload follows the rule");
  assert.strictEqual((await post({ action: "setRule", id, title: "", needsParent: true })).statusCode, 400);
  assert.strictEqual((await post({ action: "setRule", id, title: "x", needsParent: "yes" })).statusCode, 400);
});
