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

// Each family's phone holds its own key for its child (see familyCheck in meal-rota.js). The helper plays every
// family honestly: it sends the key that belongs to byChild. Tests of the lock itself call rota.handler directly.
const crypto = require("crypto");
const famKey = (child) => crypto.createHash("sha256").update("test-family-" + String(child || "").toLowerCase()).digest("hex").slice(0, 32);
let ipN = 0; const freshIp = () => ({ "x-nf-client-connection-ip": "10.0." + (++ipN >> 8 & 255) + "." + (ipN & 255) });
const OWNER_KEY = "test-owner-key-0123456789abcdef";
process.env.ROTA_OWNER_KEY = OWNER_KEY;
const post = (b) => rota.handler({ httpMethod: "POST", headers: freshIp(), body: JSON.stringify(b.byChild && !b.key ? Object.assign({ key: famKey(b.byChild) }, b) : b) });
const ownerPost = (b) => rota.handler({ httpMethod: "POST", headers: { "x-owner-key": OWNER_KEY }, body: JSON.stringify(b) });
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

test("grocery lists are stored per day and capped", async () => {
  const id = await make([
    { date: "2026-11-06", child: "Anagha", meals: 29, groceries: "beans - 1/4 kg, potato - 2" },
    { date: "2026-11-12", child: "Anika", meals: 29 },
    { date: "2026-11-16", child: "Niranthara", groceries: "y".repeat(2000) },
  ]);
  const b = json(await get(id));
  assert.strictEqual(b.days.find(d => d.date === "2026-11-06").groceries, "beans - 1/4 kg, potato - 2");
  assert.strictEqual(b.days.find(d => d.date === "2026-11-12").groceries, "", "none given, none stored");
  assert.ok(b.days.find(d => d.date === "2026-11-16").groceries.length <= 500);
});

test("refresh fills in lists and adds new days; a swap and a pending request survive when the sheet still names the same family", async () => {
  const id = await make();                                   // seeded with no grocery lists
  // a swap goes through, and another is left pending
  let b = json(await post({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha" }));
  await post({ action: "acceptSwap", id, pid: b.proposals[0].pid, byChild: "Anika" });
  await post({ action: "proposeSwap", id, fromDate: "2026-11-16", toDate: "2026-11-06", byChild: "Niranthara" });
  // the organiser re-reads the sheet, where the original names are still printed
  b = json(await ownerPost({ action: "refresh", id,
    days: [
      { date: "2026-11-06", child: "Anagha", groceries: "beans - 1/4 kg" },
      { date: "2026-11-12", child: "Anika", groceries: "carrot - 2" },
      { date: "2026-11-16", child: "Niranthara", groceries: "rice - 1/2 kg" },
      { date: "2026-12-04", child: "Zoya", meals: 29, groceries: "oats - 500 gms" },
    ],
    events: [{ date: "2026-11-09", title: "Deepavali", type: "holiday" }] }));
  assert.strictEqual(b.days.find(d => d.date === "2026-11-06").groceries, "beans - 1/4 kg", "list filled in");
  assert.strictEqual(childOn(b, "2026-11-06"), "Anika", "the swap is kept, the sheet's stale name does not win");
  assert.strictEqual(childOn(b, "2026-11-12"), "Anagha");
  assert.strictEqual(b.proposals.length, 1, "the pending request is untouched");
  assert.strictEqual(childOn(b, "2026-12-04"), "Zoya", "a new month's day is added");
  assert.deepStrictEqual(b.days.map(d => d.date), ["2026-11-06", "2026-11-12", "2026-11-16", "2026-12-04"], "kept in date order");
  assert.deepStrictEqual(b.events.map(e => e.title), ["Deepavali"], "events replaced");
  // it persists for the next reader, and an unknown id is refused
  assert.strictEqual(json(await get(id)).days.length, 4);
  assert.strictEqual((await ownerPost({ action: "refresh", id: "nosuchid", days: [] })).statusCode, 404);
});

// ---- anonymous usage counts ----
const stats = (days = 1) => rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { stats: "1", days: String(days) } });

test("usage counts: different phones are counted once each, actions are counted, nothing personal is kept", async () => {
  const ev = (device, name, text) => post({ action: "event", name, device, text });
  await ev("phoneaaaa1", "open"); await ev("phoneaaaa1", "open"); await ev("phonebbbb2", "open");
  await ev("phoneaaaa1", "picked_child"); await ev("phoneaaaa1", "plan_open"); await ev("phonebbbb2", "menu_chosen");
  await ev("phonebbbb2", "error", "Could not reach the server. Check Anagha's link http://x.y/z?id=abc <script>");
  assert.strictEqual((await ev("phoneaaaa1", "not_a_real_event")).statusCode, 200, "unknown names are ignored, not an error");
  const today = json(await stats()).days[0];
  assert.strictEqual(today.day, rota._istDay(new Date()));
  assert.strictEqual(today.people, 2, "two different phones");
  assert.strictEqual(today.actions.open, 3);
  assert.strictEqual(today.peopleWhoDid.open, 2, "two phones opened it");
  assert.strictEqual(today.peopleWhoDid.picked_child, 1);
  assert.strictEqual(today.actions.not_a_real_event, undefined);
  assert.strictEqual(today.errors.length, 1);
  assert.ok(!/[<>\/:?=]/.test(today.errors[0].text), "error text is stripped of markup and links");
  // no rota id, child name or message ever goes into the counts
  const raw = JSON.stringify(json(await stats(3)));
  assert.ok(!/<script>|http:|\/\/|\?id=/.test(raw), "no markup or links in what is stored");
  assert.strictEqual(json(await stats(99)).days.length, 14, "at most two weeks at a time");
});

test("usage counts: the last-N-hours timeline says what each phone tapped, in order, with no device ids or personal text", async () => {
  const ev = (device, name, dtype) => post({ action: "event", name, device, dtype });
  await ev("tlphoneaaa1", "open", "mobile"); await ev("tlphoneaaa1", "picked_child", "mobile"); await ev("tlphonebbb2", "open", "desktop"); await ev("tlphonebbb2", "standup_wa", "desktop"); await ev("tlphoneaaa1", "order_instamart", "mobile");
  const j = json(await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { stats: "1", hours: "12" } }));
  const mine = j.events.filter(e => /^(open|picked_child|standup_wa|order_instamart)$/.test(e.action)).slice(-5);
  assert.deepStrictEqual(mine.map(e => e.action), ["open", "picked_child", "open", "standup_wa", "order_instamart"], "in the order they happened");
  assert.ok(mine[0].phone === mine[1].phone && mine[1].phone === mine[4].phone && mine[2].phone === mine[3].phone && mine[0].phone !== mine[2].phone, "one label per phone, a different one for the other phone");
  assert.ok(!/tlphone/.test(JSON.stringify(j)), "no device id is ever shown");
  const t = (await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { stats: "1", hours: "12", format: "text" } })).body;
  // grouped by visit: a header line per phone and visit, then that visit's taps in order
  const visits = t.split(/\n\n/);
  const phoneVisit = visits.find(v => /^Phone \d+, /.test(v) && /tapped their child's name/.test(v));
  assert.ok(phoneVisit, "a phone visit lists the child pick");
  assert.ok(phoneVisit.indexOf("opened the page") < phoneVisit.indexOf("tapped their child's name") && phoneVisit.indexOf("tapped their child's name") < phoneVisit.indexOf("tapped Instamart"), "in order inside the visit");
  assert.ok(visits.some(v => /^Laptop \d+, /.test(v) && /sent a stand-up or observation reminder to WhatsApp/.test(v)), "a desktop device is labelled Laptop, not Phone");
  assert.match(t, /^Last 12 hours \(India time\): \d+ taps? from \d+ devices? in \d+ visits?/);
  assert.ok(!/[–—]/.test(t), "no long dashes");
  const whole = json(await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { stats: "1", days: "1" } }));
  assert.ok(Array.isArray(whole.recent) && whole.recent.some(e => e.action === "order_instamart" && e.what === "tapped Instamart" && /^\d{4}-\d\d-\d\dT/.test(e.at)), "the normal stats response carries the last 24 hours of taps, with time and action");
  assert.ok(!/tlphone/.test(JSON.stringify(whole)), "and still no device ids");
  const old = whole.days[0];
  assert.ok(old.actions.standup_wa >= 1 && old.peopleWhoDid.standup_wa >= 1, "the daily counts still carry every action");
});

test("usage counts: one tap's events arrive together and none is lost, even when another phone writes at the same moment", async () => {
  const st = fakeGetStore({ name: "vaara-meal-rota-stats" });
  // a batch of two events from one tap is stored as two log lines, each with its own words
  await post({ action: "event", device: "batchphone1", dtype: "mobile", name: "coming_up_open", text: "Coming up for you: Kriyothsava 2026, Sat 12 Dec",
    events: [{ name: "coming_up_open", text: "Coming up for you: Kriyothsava 2026, Sat 12 Dec" }, { name: "kriyothsava_card" }] });
  let day = await st.get(rota._istDay(new Date()));
  const mine = day.log.filter(e => e.d === "batchpho");
  assert.deepStrictEqual(mine.map(e => e.n), ["coming_up_open", "kriyothsava_card"], "both events of the tap are kept, in order");
  assert.strictEqual(mine[0].x, "Coming up for you: Kriyothsava 2026, Sat 12 Dec");
  // another phone's write lands between this write and its check: the check sees its own events missing and writes again
  let clobbered = false;
  const stores = fakeStores["vaara-meal-rota-stats"], key = rota._istDay(new Date());
  const before = JSON.parse(JSON.stringify(stores[key]));
  let writes = 0;
  Object.defineProperty(stores, key, { configurable: true, enumerable: true,
    get() { return this.__v; },
    set(v) { writes++; this.__v = (writes === 1 && !clobbered) ? (clobbered = true, before) : v; } });
  stores.__v = before;
  await post({ action: "event", device: "racephone22", dtype: "mobile", name: "grocery_copy", text: "Your day: Tue 8 Dec" });
  const after = stores.__v;
  delete stores[key]; Object.defineProperty(stores, key, { configurable: true, enumerable: true, writable: true, value: after }); delete stores.__v;
  assert.ok(clobbered, "the first write was overwritten by the other phone");
  assert.ok(writes >= 2, "so it was written again");
  assert.ok(after.log.some(e => e.d === "racephon" && e.n === "grocery_copy"), "and the tap is there in the end");
  assert.ok(after.counts.grocery_copy >= 1, "and counted");
});

test("usage counts: the timeline groups each visit under how it was opened, and names what was tapped and where", async () => {
  const ev = (name, text) => post({ action: "event", device: "visitphone9", dtype: "mobile", name, text });
  await ev("open", "Brahmakamala, browser, from a reminder, child picked");
  await ev("grocery_whatsapp", "Your day: Tue 8 Dec");
  await ev("tap", "Day details, Tue 8 Dec: Close");
  await ev("tap", "Coming up for you: opened Kriyothsava 2026, Sat 12 Dec");
  await ev("error", "Could not reach Anagha's page http://x.y");
  const t = (await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { stats: "1", hours: "1", format: "text" } })).body;
  const v = t.split(/\n\n/).find(b => /from a reminder/.test(b));
  assert.ok(v, t);
  assert.match(v, /^Phone \d+, \w{3} \d\d:\d\d \(Brahmakamala, browser, from a reminder, child picked\)/, "the visit says how the page was opened");
  assert.match(v, /tapped Send grocery list on WhatsApp, on Your day \(Tue 8 Dec\)/, "a named tap says which day");
  assert.match(v, /tapped "Close" in Day details, Tue 8 Dec/, "a plain tap says the words and the area");
  assert.match(v, /opened "Kriyothsava 2026, Sat 12 Dec" in Coming up for you/);
  assert.ok(!/Anagha|http/.test(t), "an error's words never go into the timeline");
  assert.ok(!/visitphone/.test(t), "no device id");
  assert.ok(!/[–—]/.test(t), "no long dashes");
});

test("usage counts: a broken counter never breaks the page", async () => {
  const r = await post({ action: "event" });
  assert.strictEqual(r.statusCode, 200);
});

test("default class schedule: opening it fills the school's grocery lists once, and never moves a day", async () => {
  const seed = require("../netlify/functions/_meal-seed.js");
  const first = seed.days[0], swappedDay = seed.days[1];
  // the live schedule as it is today: right days, no grocery lists, one day already swapped to another family
  fakeStores["vaara-meal-rotas"]["kvhgc967"] = {
    school: "Brahmakamala", proposals: [], events: [{ date: "2026-11-09", title: "Deepavali", type: "holiday" }], createdAt: 1,
    days: [
      { date: first.date, child: first.child, original: first.child, weekday: first.weekday, meals: null, groceries: "", swapped: false },
      { date: swappedDay.date, child: "Someone Else", original: swappedDay.child, weekday: swappedDay.weekday, meals: 29, groceries: "", swapped: true },
    ],
  };
  const b = json(await get("kvhgc967"));
  const d1 = b.days.find(d => d.date === first.date);
  assert.strictEqual(d1.groceries, first.groceries, "grocery list filled in");
  assert.strictEqual(d1.meals, first.meals);
  const d2 = b.days.find(d => d.date === swappedDay.date);
  assert.strictEqual(d2.child, "Someone Else", "a swapped day stays with the family that took it");
  assert.strictEqual(d2.swapped, true);
  assert.strictEqual(d2.groceries, swappedDay.groceries);
  assert.ok(b.events.some(e => e.date === "2026-11-09" && e.title === "Deepavali"), "the school's own events are kept");
  assert.ok(b.days.length >= seed.days.length, "days missing from the schedule are added");
  // an organiser's own edit wins, and it only runs once
  b.days.find(d => d.date === first.date).groceries = "edited by organiser";
  fakeStores["vaara-meal-rotas"]["kvhgc967"] = b;
  assert.strictEqual(json(await get("kvhgc967")).days.find(d => d.date === first.date).groceries, "edited by organiser");
});

test("default class schedule: the school's annual calendar is merged in once; the live sheet wins on a date and type it lists", async () => {
  const ev = require("../netlify/functions/_school-events-seed.js");
  fakeStores["vaara-meal-rotas"]["kvhgc967"] = {
    school: "Brahmakamala", proposals: [], createdAt: 1, seeded: 1, days: [],
    events: [{ date: "2027-01-08", title: "PD Day (sheet wording)", type: "halfday", half: true },
      { date: "2026-12-23", title: "Professional Development Day", type: "halfday", half: true }],
  };
  const b = json(await get("kvhgc967"));
  assert.ok(b.events.length > 40, "calendar events added");
  assert.strictEqual(b.events.filter(e => e.date === "2027-01-08" && e.type === "halfday").length, 1, "no duplicate where the sheet already has it");
  assert.strictEqual(b.events.find(e => e.date === "2027-01-08").title, "PD Day (sheet wording)", "the sheet's wording stays");
  // 18 Dec 2026, the school by phone: 22 Dec is the last working day and a full day, the holidays start 23 Dec.
  // That wins over the sheet's 23 Dec half day.
  assert.deepStrictEqual(b.events.filter(e => e.date === "2026-12-23").map(e => e.type + " " + e.title), ["holiday Christmas Holidays"]);
  assert.deepStrictEqual(b.events.filter(e => e.date === "2026-12-22").map(e => e.type + " " + e.title + " " + e.half), ["event Last school day before the holidays false"]);
  // the school's monthly sheet (25 Nov 2026): 18 Dec is a regular working day, 11 Dec is a half day
  assert.ok(!b.events.some(e => e.date === "2026-12-18"), "18 Dec is a normal school day with lunch: no half day on it");
  const cs = b.events.find(e => e.date === "2026-12-11" && /Community Service/.test(e.title));
  assert.strictEqual(cs.half, true, "Community Service Day is a half day for children");
  assert.strictEqual(cs.type, "event");
  assert.ok(b.events.some(e => e.date === "2027-02-26" && /Extended family/.test(e.title)), "Care takers / Extended family Day is there");
  assert.ok(!b.events.some(e => /stand.?up|observation/i.test(e.title)), "stand-ups and observations stay with the live school sheets");
  // an Update from the school sheet replaces the sheet's events but keeps the annual calendar
  const r = json(await ownerPost({ action: "refresh", id: "kvhgc967", days: [], events: [{ date: "2026-11-30", title: "Something new", type: "event" }] }));
  assert.ok(r.events.some(e => e.title === "Something new"));
  assert.ok(r.events.some(e => e.date === "2027-03-25" && e.title === "Summer Gathering"), "annual calendar survives Update");
  assert.ok(ev.events.every(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.title && e.title.length <= 80));
  // other schedules never get it
  const id = await make();
  assert.strictEqual(json(await get(id)).events.length, 0);
});

test("community service day is an event, not an outing, even when an older sheet read stored it as one", async () => {
  fakeStores["vaara-meal-rotas"]["kvhgc967"] = {
    school: "Brahmakamala", proposals: [], createdAt: 1, seeded: 1, days: [],
    events: [{ date: "2026-12-11", title: "Community Service Day", type: "outing" }, { date: "2027-03-10", title: "Class picnic", type: "outing" }],
  };
  const b = json(await get("kvhgc967"));
  const cs = b.events.filter(e => e.date === "2026-12-11");
  assert.strictEqual(cs.length, 1, "one copy, not two");
  assert.strictEqual(cs[0].type, "event");
  assert.strictEqual(b.events.find(e => e.title === "Class picnic").type, "outing", "a real outing stays an outing");
  fakeStores["vaara-meal-rotas"]["kvhgc967"] = { school: "Brahmakamala", proposals: [], createdAt: 1, seeded: 1, days: [], events: [{ date: "2026-12-19", title: "Kriyothsava / Family Photo", type: "event" }] };
  const c = json(await get("kvhgc967")).events.filter(e => e.date === "2026-12-19");
  assert.deepStrictEqual(c.map(e => e.title), [], "nothing on the 19th: Kriyothsava is over and the Family Photo was taken off (18 Dec)");
});

test("other schedules are never filled from the bundled sheet", async () => {
  const id = await make();
  const b = json(await get(id));
  assert.ok(b.days.every(d => !d.groceries));
  assert.strictEqual(b.seeded, undefined);
});

test("usage counts: ?format=text gives plain English a parent-time-starved owner can read at a glance", async () => {
  const ev = (device, name, dtype) => post({ action: "event", name, device, dtype });
  await ev("txtphone01", "open", "mobile"); await ev("txtphone01", "open", "mobile"); await ev("txtphone02", "open", "desktop");
  await ev("txtphone01", "picked_child", "mobile"); await ev("txtphone02", "grocery_whatsapp", "desktop");
  const r = await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { stats: "1", days: "1", format: "text" } });
  assert.strictEqual(r.statusCode, 200);
  assert.match(r.headers["Content-Type"], /text\/plain/);
  assert.match(r.body, /^Today, \d{1,2} \w{3} \(India time\)/);
  assert.match(r.body, /\d+ devices? opened it/);
  const day = JSON.parse((await stats()).body).days[0];
  const phones = (n, label) => new RegExp("(^|\\n)" + n + (n === 1 ? " phone " : " phones ") + label + "(\\n|$)");
  assert.match(r.body, new RegExp("(^|\\n)" + day.people + (day.people === 1 ? " device " : " devices ") + "opened it(\\n|$)"));
  assert.match(r.body, /Of those:.*phone/, "the device mix names phones"); assert.match(r.body, /Of those:.*laptop/, "and laptops");
  assert.match(r.body, phones(day.peopleWhoDid.picked_child, "tapped their child's name"));
  assert.match(r.body, phones(day.peopleWhoDid.grocery_whatsapp, "tapped Send grocery list on WhatsApp, on Your day"));
  assert.ok(day.peopleWhoDid.picked_child >= 1 && day.peopleWhoDid.grocery_whatsapp >= 1);
  assert.match(r.body, day.errors.length ? /problems? hit:/ : /No problems hit/);
  assert.ok(!/[{}\[\]"]/.test(r.body), "no JSON punctuation");
  assert.ok(!/[–—]/.test(r.body), "no dashes");
  const j = JSON.parse((await stats()).body);
  assert.ok(Array.isArray(j.days), "the default is still JSON, so the daily report keeps working");
});

test("the school's 'Regular working day' lines are not kept as events", async () => {
  fakeStores["vaara-meal-rotas"]["kvhgc967"] = {
    school: "Brahmakamala", proposals: [], createdAt: 1, seeded: 1, days: [],
    events: [{ date: "2026-12-18", title: "Regular working day", type: "event", half: false }, { date: "2026-12-12", title: "Kriyothsava 2026 - Born to Move", type: "event", half: false }],
  };
  const b = json(await get("kvhgc967"));
  assert.ok(!b.events.some(e => e.date === "2026-12-18"), "18 Dec shows nothing: it is an ordinary day");
  assert.ok(b.events.some(e => e.date === "2026-12-12"), "real events stay");
  // and an Update that reads the line again does not bring it back
  const r = json(await ownerPost({ action: "refresh", id: "kvhgc967", days: [], events: [{ date: "2026-12-18", title: "Normal school day", type: "event" }] }));
  assert.ok(!r.events.some(e => e.date === "2026-12-18"));
});


test("Paarijatha's page shows the school's spelling, and /paarijatha opens it", async () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "netlify.toml"), "utf8");
  assert.match(src, /from = "\/paarijatha"\s+to = "\/meal-rota\.html\?id=4y97jjqg"\s+status = 200/);
  assert.match(src, /for = "\/paarijatha"/);
  const fn = require("fs").readFileSync(require("path").join(__dirname, "..", "netlify", "functions", "meal-rota.js"), "utf8");
  assert.match(fn, /CLASS_NAMES = \{ "4y97jjqg": "Paarijatha" \}/);
  assert.match(fn, /if \(CLASS_NAMES\[id\]\) rota\.school = CLASS_NAMES\[id\];/);
});


test("notification stats: allowed and blocked turn-ons and the reminder counts show on one line a day", async () => {
  const ev = (device, name, text) => post({ action: "event", name, device, dtype: "mobile", text });
  await ev("ntfdev0001", "notify_enabled"); await ev("ntfdev0002", "notify_denied_failed", "denied"); await ev("ntfdev0003", "reminders_on");
  await require("../netlify/functions/_reminder-stats.js").addReminderCounts({ sent: 3, failed: 1, expired: 0 }, "410 gone");
  const j = JSON.parse((await stats()).body).days[0];
  assert.ok(j.peopleWhoDid.notify_enabled >= 1 && j.peopleWhoDid.notify_denied_failed >= 1 && j.peopleWhoDid.reminders_on >= 1, "all three events are recorded");
  assert.ok(j.reminders.sent >= 3 && j.reminders.failed >= 1);
  const r = await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { stats: "1", days: "1", format: "text" } });
  const line = r.body.split("\n").find(l => /^Notifications today:/.test(l));
  assert.ok(line, "the stats text has the notifications line");
  assert.match(line, /^Notifications today: \d+ turned on, \d+ blocked or failed, \d+ reminders sent, \d+ reminders failed$/);
  assert.match(r.body, /Last reminder problem: 410 gone/);
  assert.ok(!/[–—]/.test(r.body));
  const tl = await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { stats: "1", hours: "1", format: "text" } });
  assert.match(tl.body, /blocked or failed when turning on notifications/);
});


test("what was served: only the day's family can add it, phone numbers are stripped, empty clears, a sheet refresh keeps it", async () => {
  const id = await make();
  const pasted = "[26/11, 10:26] +91 99803 01471: Meal from _Annokhi's_ for *Brahmakamala*\n\n- Rava Idli\n- Peanut Chutney\nCall 98865 55886 for more";
  let b = json(await post({ action: "setMenu", id, date: "2026-11-06", byChild: "Anagha", menu: pasted }));
  const m = b.days.find(d => d.date === "2026-11-06").menu;
  assert.match(m, /^Meal from _Annokhi's_ for \*Brahmakamala\*/);
  assert.match(m, /- Rava Idli\n- Peanut Chutney/);
  assert.ok(!/\d{5}|\+91|\[26/.test(m), "no phone number or WhatsApp header is kept: " + m);
  assert.strictEqual(json(await post({ action: "setMenu", id, date: "2026-11-06", byChild: "Anika", menu: "x" })).error, "not_your_day");
  assert.strictEqual(json(await post({ action: "setMenu", id, date: "2026-12-25", byChild: "Anagha", menu: "x" })).error, "no_such_day");
  await ownerPost({ action: "refresh", id, days: DAYS });
  assert.match(json(await get(id)).days.find(d => d.date === "2026-11-06").menu, /Rava Idli/, "a refresh from the sheet does not wipe it");
  b = json(await post({ action: "setMenu", id, date: "2026-11-06", byChild: "Anagha", menu: "   " }));
  assert.strictEqual(b.days.find(d => d.date === "2026-11-06").menu, undefined);
  const long = json(await post({ action: "setMenu", id, date: "2026-11-06", byChild: "Anagha", menu: "a".repeat(2000) }));
  assert.strictEqual(long.days.find(d => d.date === "2026-11-06").menu.length, 600);
});

// ---- the school sheet decides who has a day (27 Nov 2026: the school reshuffled December) ----
async function withClock(iso, fn) {
  const realNow = Date.now, t = new Date(iso).getTime();
  Date.now = () => t;
  try { return await fn(); } finally { Date.now = realNow; }
}

test("refresh: a change the school makes in the sheet reaches the app from today on; swapped days, past days and other days are kept", async () => {
  await withClock("2026-11-27T06:00:00Z", async () => {
    const id = await make([
      { date: "2026-11-20", child: "Past Family", groceries: "old past list" },         // already gone by
      { date: "2026-12-01", child: "Old One", groceries: "old list", meals: 29 },       // the school moved this family
      { date: "2026-12-02", child: "Taken By Swap", groceries: "swap list" },            // two families traded it
      { date: "2026-12-03", child: "Stays", groceries: "same" },
      { date: "2026-12-04", child: "Pending A" },
      { date: "2026-12-07", child: "Pending B" },
    ]);
    let b = json(await get(id));
    b.days.find(d => d.date === "2026-12-02").swapped = true;
    b.days.find(d => d.date === "2026-12-01").menu = "Pasta";
    b.proposals = [{ pid: "p1", aDate: "2026-12-04", aChild: "Pending A", bDate: "2026-12-07", bChild: "Pending B", at: 1 },
                   { pid: "p2", aDate: "2026-12-01", aChild: "Old One", bDate: "2026-12-03", bChild: "Stays", at: 1 }];
    fakeStores["vaara-meal-rotas"][id] = b;
    b = json(await ownerPost({ action: "refresh", id, days: [
      { date: "2026-11-20", child: "Someone New" },
      { date: "2026-12-01", child: "New One", groceries: "new list", meals: 32 },
      { date: "2026-12-02", child: "Sheet Name", groceries: "sheet list" },
      { date: "2026-12-03", child: "Stays", groceries: "same" },
    ] }));
    const day = dt => b.days.find(d => d.date === dt);
    assert.strictEqual(day("2026-12-01").child, "New One", "the sheet's new family has the day");
    assert.strictEqual(day("2026-12-01").original, "New One");
    assert.strictEqual(day("2026-12-01").groceries, "new list", "and brings its own list");
    assert.strictEqual(day("2026-12-01").meals, 32);
    assert.strictEqual(day("2026-12-01").menu, undefined, "the old family's menu does not carry over");
    assert.strictEqual(day("2026-12-02").child, "Taken By Swap", "a swapped day stays with the family that took it");
    assert.strictEqual(day("2026-11-20").child, "Past Family", "past days are never rewritten");
    assert.strictEqual(day("2026-12-03").child, "Stays");
    assert.deepStrictEqual(b.proposals.map(p => p.pid), ["p1"], "a request that named the old family is dropped; the others stay");
  });
});

test("default class schedule: the school's December order replaces the old one, keeping swaps (27 Nov 2026)", async () => {
  await withClock("2026-11-27T06:00:00Z", async () => {
    const seed = require("../netlify/functions/_meal-seed.js");
    assert.strictEqual(seed.version, 2);
    const dec = seed.days.filter(d => d.date.startsWith("2026-12"));
    assert.strictEqual(dec.find(d => d.date === "2026-12-16").child, "Anagha", "the sheet has Anagha on 16 Dec");
    // the app as it was: the old December order (Farah on 16 Dec, Annokhi first), one day swapped
    fakeStores["vaara-meal-rotas"]["kvhgc967"] = {
      school: "Brahmakamala", proposals: [], events: [], createdAt: 1, seeded: 1,
      days: [
        { date: "2026-12-01", child: "Annokhi", original: "Annokhi", weekday: "Tuesday", meals: 32, groceries: "", swapped: false },
        { date: "2026-12-16", child: "Farah", original: "Farah", weekday: "Wednesday", meals: 32, groceries: "", swapped: false },
        { date: "2026-12-17", child: "Liya", original: "Liya", weekday: "Thursday", meals: 32, groceries: "", swapped: false },
        { date: "2026-12-21", child: "Simar", original: "Simar", weekday: "Monday", meals: 32, groceries: "", swapped: true },
      ],
    };
    const b = json(await get("kvhgc967"));
    const on = dt => b.days.find(d => d.date === dt);
    assert.strictEqual(on("2026-12-01").child, "Vaanya");
    assert.strictEqual(on("2026-12-16").child, "Anagha", "Anagha is on 16 Dec in the app, as in the sheet");
    assert.strictEqual(on("2026-12-16").groceries, dec.find(d => d.date === "2026-12-16").groceries);
    assert.strictEqual(on("2026-12-17").child, "Liya");
    assert.strictEqual(on("2026-12-21").child, "Simar", "a swapped day is left with the family that took it");
    assert.strictEqual(b.seeded, 2, "applied once");
    // the other December dates the app was missing are added
    assert.ok(b.days.some(d => d.date === "2026-12-22" && d.child === "Anika"));
  });
});

test("recordSwap: one parent records an agreed swap, it needs the agreed flag, own day, future days; undo works for 24 hours by either family only", async () => {
  await withClock("2026-11-28T06:00:00Z", async () => {
    const id = await make([
      { date: "2026-12-01", child: "Anika", weekday: "Tue" },
      { date: "2026-12-02", child: "Farah", weekday: "Wed" },
      { date: "2026-12-03", child: "Lian", weekday: "Thu" },
      { date: "2026-11-20", child: "Past Family", weekday: "Fri" },
    ]);
    const rec = (o) => post(Object.assign({ action: "recordSwap", id, fromDate: "2026-12-01", toDate: "2026-12-02", byChild: "Anika", agreed: true }, o));
    assert.strictEqual((await rec({ agreed: undefined })).statusCode, 400, "must say both agreed");
    assert.strictEqual((await rec({ agreed: "yes" })).statusCode, 400, "only a real true counts");
    assert.strictEqual((await rec({ byChild: "Farah" })).statusCode, 403, "you can only move your own day");
    assert.strictEqual((await rec({ toDate: "2026-12-01" })).statusCode, 400, "same day");
    assert.strictEqual((await rec({ toDate: "2026-11-20" })).statusCode, 400, "a day that has passed");
    let b = json(await get(id));
    assert.strictEqual(childOn(b, "2026-12-01"), "Anika", "nothing moved by the refused tries");

    const ok = await rec({});
    assert.strictEqual(ok.statusCode, 200, ok.body);
    b = json(ok);
    assert.strictEqual(childOn(b, "2026-12-01"), "Farah");
    assert.strictEqual(childOn(b, "2026-12-02"), "Anika");
    assert.ok(b.days.find(d => d.date === "2026-12-01").swapped && b.days.find(d => d.date === "2026-12-02").prev === "Farah");
    assert.strictEqual(b.swapLog.length, 1);
    const sid = b.swapLog[0].sid;

    assert.strictEqual((await post({ action: "undoSwap", id, sid, byChild: "Lian" })).statusCode, 403, "a stranger cannot undo");
    const un = await post({ action: "undoSwap", id, sid, byChild: "Farah" });
    assert.strictEqual(un.statusCode, 200);
    b = json(un);
    assert.strictEqual(childOn(b, "2026-12-01"), "Anika");
    assert.strictEqual(childOn(b, "2026-12-02"), "Farah");
    assert.ok(!b.days.find(d => d.date === "2026-12-01").swapped, "marks cleared");
    assert.strictEqual(b.swapLog.length, 0);

    // after a day it is too late
    b = json(await rec({}));
    const sid2 = b.swapLog[0].sid;
    await withClock("2026-11-29T07:00:00Z", async () => {
      const late = await post({ action: "undoSwap", id, sid: sid2, byChild: "Anika" });
      assert.strictEqual(late.statusCode, 409);
      assert.strictEqual(json(late).error, "too_late");
    });
    assert.strictEqual(childOn(json(await get(id)), "2026-12-01"), "Farah", "still swapped");
  });
});

// ---- privacy locks (Nov 2026): owner-only parts, family keys, rate limits ----
const raw = (b, headers) => rota.handler({ httpMethod: "POST", headers: headers || freshIp(), body: JSON.stringify(b) });
const KEY_A = "a".repeat(32), KEY_B = "b".repeat(32);

test("lock: only the owner key can rewrite the schedule from the sheet", async () => {
  const id = await make();
  const r = await raw({ action: "refresh", id, days: [{ date: "2026-11-06", child: "Stranger" }] });
  assert.strictEqual(r.statusCode, 403);
  assert.strictEqual(json(r).error, "owner_only");
  assert.strictEqual(childOn(json(await get(id)), "2026-11-06"), "Anagha", "nothing changed");
  const wrong = await raw({ action: "refresh", id, days: [{ date: "2026-11-06", child: "Stranger" }], ownerKey: "not-the-key-at-all-000" });
  assert.strictEqual(wrong.statusCode, 403);
});

test("lock: the counts, the tap timeline and the sync log need the owner key", async () => {
  for (const q of [{ stats: "1", days: "7", format: "text" }, { stats: "1", hours: "48", format: "text" }, { sync: "1" }]) {
    assert.strictEqual((await rota.handler({ httpMethod: "GET", queryStringParameters: q })).statusCode, 403, JSON.stringify(q));
    assert.strictEqual((await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": "wrong-wrong-wrong-wrong" }, queryStringParameters: q })).statusCode, 403);
    assert.strictEqual((await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: q })).statusCode, 200);
    assert.strictEqual((await rota.handler({ httpMethod: "GET", queryStringParameters: Object.assign({ key: OWNER_KEY }, q) })).statusCode, 200, "a key in the link works too");
  }
  const saved = process.env.ROTA_OWNER_KEY; delete process.env.ROTA_OWNER_KEY;
  try {
    assert.strictEqual((await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { stats: "1" } })).statusCode, 403, "with no owner key set up, nobody gets in");
  } finally { process.env.ROTA_OWNER_KEY = saved; }
});

test("lock: typing another family's name is not enough to change their day", async () => {
  const id = await make();
  assert.strictEqual((await raw({ action: "claim", id, child: "Anagha", key: KEY_A })).statusCode, 200, "Anagha's phone claims her");
  // a stranger picks Anagha's name and tries everything
  const tries = [
    { action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha", key: KEY_B },
    { action: "setMenu", id, date: "2026-11-06", byChild: "Anagha", menu: "junk", key: KEY_B },
    { action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha" },
  ];
  for (const t of tries) {
    const r = await raw(t);
    assert.strictEqual(r.statusCode, 403, JSON.stringify(t));
    assert.strictEqual(json(r).error, "not_your_family");
  }
  let b = json(await get(id));
  assert.deepStrictEqual(b.proposals, []);
  assert.ok(!b.days[0].menu);
  // the real phone still can
  const ok = await raw({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha", key: KEY_A });
  assert.strictEqual(ok.statusCode, 200, ok.body);
  // and the family being asked must hold their own key to accept
  const pid = json(ok).proposals[0].pid;
  await raw({ action: "claim", id, child: "Anika", key: KEY_B });
  assert.strictEqual((await raw({ action: "acceptSwap", id, pid, byChild: "Anika", key: KEY_A })).statusCode, 403);
  assert.strictEqual(childOn(json(await get(id)), "2026-11-06"), "Anagha");
  assert.strictEqual((await raw({ action: "acceptSwap", id, pid, byChild: "Anika", key: KEY_B })).statusCode, 200);
  assert.strictEqual(childOn(json(await get(id)), "2026-11-06"), "Anika");
});

test("claim: first phone claims, the same key again is fine, a second key is told the child is set up elsewhere", async () => {
  const id = await make();
  assert.strictEqual((await raw({ action: "claim", id, child: "anagha", key: KEY_A })).statusCode, 200);
  assert.strictEqual((await raw({ action: "claim", id, child: "Anagha", key: KEY_A })).statusCode, 200, "a linked second phone holds the same key");
  const r = await raw({ action: "claim", id, child: "Anagha", key: KEY_B });
  assert.strictEqual(r.statusCode, 403);
  assert.strictEqual(json(r).error, "claimed");
  assert.strictEqual((await raw({ action: "claim", id, child: "Nobody", key: KEY_B })).statusCode, 404);
  assert.strictEqual((await raw({ action: "claim", id, child: "Anika", key: "short" })).statusCode, 403, "a key must look like a real random key");
  // only the owner can unlink, and then the next phone claims
  assert.strictEqual((await raw({ action: "unlinkFamily", id, child: "Anagha" })).statusCode, 403);
  assert.strictEqual((await ownerPost({ action: "unlinkFamily", id, child: "Anagha" })).statusCode, 200);
  assert.strictEqual((await raw({ action: "claim", id, child: "Anagha", key: KEY_B })).statusCode, 200);
});

test("the family keys never leave the server; the owner sees only which families are linked", async () => {
  const id = await make();
  await raw({ action: "claim", id, child: "Anagha", key: KEY_A });
  const pubBody = (await get(id)).body;
  assert.ok(!/families|[a-f0-9]{64}/.test(pubBody), "no key hashes in what parents get");
  const sw = await raw({ action: "proposeSwap", id, fromDate: "2026-11-06", toDate: "2026-11-12", byChild: "Anagha", key: KEY_A });
  assert.ok(!/families|[a-f0-9]{64}/.test(sw.body), "nor in a write's reply");
  const own = json(await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: { id } }));
  assert.deepStrictEqual(own.linkedFamilies, ["anagha"]);
});

test("rate limit: one connection hammering the page is stopped, taps have their own allowance", async () => {
  // _rate-limit.js loads its storage when first called, so the in-memory fake is put back for this test
  Module.prototype.require = function (mid) { return mid === "@netlify/blobs" ? { getStore: fakeGetStore } : originalRequire.apply(this, arguments); };
  try { await rateLimitChecks(); } finally { Module.prototype.require = originalRequire; }
});
async function rateLimitChecks() {
  const id = await make();
  const ip = { "x-nf-client-connection-ip": "10.99.0.1" };
  let last;
  for (let i = 0; i < 61; i++) last = await raw({ action: "declineSwap", id, pid: "none", byChild: "Anagha", key: KEY_A }, ip);
  assert.strictEqual(last.statusCode, 429);
  const tap = await raw({ action: "event", name: "open", device: "abc" }, ip);
  assert.strictEqual(tap.statusCode, 200, "counting taps is a separate bucket");
  const other = await raw({ action: "declineSwap", id, pid: "none", byChild: "Anagha", key: KEY_A }, { "x-nf-client-connection-ip": "10.99.0.2" });
  assert.strictEqual(other.statusCode, 200, "another phone is not affected");
  for (let i = 0; i < 5; i++) await raw({ action: "create", days: DAYS }, { "x-nf-client-connection-ip": "10.99.0.3" });
  assert.strictEqual((await raw({ action: "create", days: DAYS }, { "x-nf-client-connection-ip": "10.99.0.3" })).statusCode, 429, "no filling storage with new class pages");
}

test("the read-only stats key can read the counts and the sync log, and nothing else", async () => {
  const k = rota._statsKey();
  assert.match(k, /^st-[a-f0-9]{32}$/);
  assert.notStrictEqual(k, OWNER_KEY);
  for (const q of [{ stats: "1", days: "7", format: "text" }, { stats: "1", hours: "24", format: "text" }, { sync: "1" }]) {
    assert.strictEqual((await rota.handler({ httpMethod: "GET", queryStringParameters: Object.assign({ key: k }, q) })).statusCode, 200, JSON.stringify(q));
  }
  const id = await make();
  const r = await raw({ action: "refresh", id, days: [{ date: "2026-11-06", child: "Stranger" }], ownerKey: k });
  assert.strictEqual(r.statusCode, 403, "it cannot rewrite the schedule");
  assert.strictEqual((await raw({ action: "unlinkFamily", id, child: "Anagha", ownerKey: k })).statusCode, 403, "nor unlink a family");
  const own = json(await rota.handler({ httpMethod: "GET", queryStringParameters: { id, key: k } }));
  assert.ok(!own.linkedFamilies, "nor see which families are linked");
  const saved = process.env.ROTA_OWNER_KEY; delete process.env.ROTA_OWNER_KEY;
  try { assert.strictEqual((await rota.handler({ httpMethod: "GET", queryStringParameters: { stats: "1", key: k } })).statusCode, 403, "no owner key set up, no stats key"); }
  finally { process.env.ROTA_OWNER_KEY = saved; }
});
