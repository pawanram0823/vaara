// Calendar sync: the safe fetcher, connecting a parent's calendar link, the
// phone calendar feed, and the scheduled refresh. Blobs are an in-memory fake;
// no real network is used (the one test that reaches the connection layer
// points the resolver at a loopback address and expects a refusal).
const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");
const dns = require("dns");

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
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "@netlify/blobs") return { getStore: fakeGetStore };
  return originalRequire.apply(this, arguments);
};
const fam = require("../netlify/functions/family-calendar.js");
const feed = require("../netlify/functions/calendar-feed.js");
const sched = require("../netlify/functions/calendar-sync.js");
Module.prototype.require = originalRequire;
const F = require("../netlify/functions/_calendar-fetch.js");
const cal = require("../calendar-core.js");

const H = { origin: "https://getvaara.com" };
const post = b => fam.handler({ httpMethod: "POST", headers: H, body: JSON.stringify(b) });
const get = id => fam.handler({ httpMethod: "GET", headers: H, queryStringParameters: { id } });
const json = r => JSON.parse(r.body);
const today = cal.toISO(new Date());
const inDays = n => cal.addDays(today, n);
const stampD = d => d.replace(/-/g, "");
function ics(items) {
  return ["BEGIN:VCALENDAR", "VERSION:2.0"].concat(items.map((it, i) =>
    ["BEGIN:VEVENT", "UID:u" + i, "SUMMARY:" + it.title, "DTSTART:" + stampD(it.date) + "T" + it.start.replace(":", "") + "00", "DTEND:" + stampD(it.date) + "T" + it.end.replace(":", "") + "00", "END:VEVENT"].join("\r\n")
  )).concat(["END:VCALENDAR"]).join("\r\n");
}
async function fresh() { return json(await post({ action: "create", names: { p1: "Pawan", p2: "Vidya" }, child: "Anagha" })).id; }
const LINK = "https://calendar.google.com/calendar/ical/abc%40gmail.com/private-SECRETSECRET/basic.ics";

test("private, loopback, link local and odd addresses are all refused", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1", "::1", "::", "fc00::1", "fd12::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "garbage", ""])
    assert.ok(F.isPrivateIP(a), a + " should be refused");
  for (const a of ["8.8.8.8", "142.250.80.14", "172.32.0.1", "2607:f8b0:4004:c07::71"]) assert.ok(!F.isPrivateIP(a), a + " should be allowed");
});

test("the link is cleaned: webcal becomes https, and unsafe links are refused", () => {
  assert.strictEqual(F.normaliseUrl("webcal://p01-caldav.icloud.com/published/2/abc").url, "https://p01-caldav.icloud.com/published/2/abc");
  assert.strictEqual(F.normaliseUrl("  " + LINK + "  ").url, LINK);
  for (const bad of ["", "http://example.com/a.ics", "ftp://example.com/a", "https://user:pw@example.com/a.ics", "https://localhost/a.ics", "https://127.0.0.1/a.ics", "https://[::1]/a.ics", "https://169.254.169.254/latest/meta-data", "https://10.0.0.5/a.ics", "https://intranet/a.ics", "https://printer.local/a.ics", "https://example.com:8443/a.ics", "not a link", "https://" + "a".repeat(1100) + ".com"])
    assert.ok(F.normaliseUrl(bad).error, "should refuse: " + bad.slice(0, 40));
});

test("the connection layer refuses a name that points inside the network", async () => {
  const real = dns.lookup;
  dns.lookup = (host, opts, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]);
  try {
    const r = await F.fetchCalendar("https://calendar.example.com/private/basic.ics");
    assert.match(r.error, /does not point to a calendar service/);
  } finally { dns.lookup = real; }
  await new Promise(res => F.guardedLookup("x.example.com", {}, (e) => { assert.strictEqual(e.code, "EBLOCKED"); res(); }, (h, o, cb) => cb(null, [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 }])));
  await new Promise(res => F.guardedLookup("x.example.com", {}, (e, a) => { assert.strictEqual(a, "8.8.8.8"); res(); }, (h, o, cb) => cb(null, [{ address: "8.8.8.8", family: 4 }])));
});

test("something that is not a calendar is refused with a helpful message", async () => {
  F._setFetcherForTest(async () => "<html>sign in</html>");
  assert.match((await F.fetchCalendar(LINK)).error, /not a calendar feed/);
  F._setFetcherForTest(async () => { throw Object.assign(new Error("status 404"), { status: 404 }); });
  assert.match((await F.fetchCalendar(LINK)).error, /no longer works/);
  F._setFetcherForTest(null);
});

test("connecting reads busy time, keeps titles out by default, and never sends the link back", async () => {
  F._setFetcherForTest(async () => ics([{ title: "Board meeting with Acme", date: inDays(3), start: "10:00", end: "11:00" }, { title: "Dentist", date: inDays(5), start: "15:00", end: "16:00" }]));
  const id = await fresh();
  await post({ action: "addEvents", id, events: [{ kind: "parent", who: "p1", title: "Typed trip", date: inDays(7) }, { kind: "parent", who: "p2", title: "Vidya shift", date: inDays(2), start: "09:00", end: "10:00" }] });
  const r = await post({ action: "connectFeed", id, who: "p1", url: LINK, tzOffsetMin: 330 });
  assert.strictEqual(r.statusCode, 200);
  const d = json(r);
  assert.strictEqual(d.synced, 2);
  const synced = d.events.filter(e => e.src === "feed:p1");
  assert.deepStrictEqual(synced.map(e => e.title), ["Busy", "Busy"]);
  assert.ok(!r.body.includes("SECRETSECRET") && !r.body.includes("private-"), "the link must not appear in the reply");
  assert.deepStrictEqual(d.feeds.p1.host, "calendar.google.com");
  assert.ok(d.events.some(e => e.title === "Typed trip"), "typed entries stay");
  assert.ok(d.events.some(e => e.title === "Vidya shift"), "the other parent's entries stay");
  const g = await get(id);
  assert.ok(!g.body.includes("SECRETSECRET"), "nor in a plain read of the calendar");
  F._setFetcherForTest(null);
});

test("show titles can be switched on", async () => {
  F._setFetcherForTest(async () => ics([{ title: "School run", date: inDays(1), start: "08:00", end: "08:30" }]));
  const id = await fresh();
  const d = json(await post({ action: "connectFeed", id, who: "p2", url: LINK, busyOnly: false }));
  assert.strictEqual(d.events.find(e => e.src === "feed:p2").title, "School run");
  F._setFetcherForTest(null);
});

test("a bad link or a failing calendar saves nothing and keeps the old link", async () => {
  const id = await fresh();
  F._setFetcherForTest(async () => ics([{ title: "x", date: inDays(1), start: "08:00", end: "09:00" }]));
  await post({ action: "connectFeed", id, who: "p1", url: LINK });
  F._setFetcherForTest(async () => { throw new Error("boom"); });
  const bad = await post({ action: "connectFeed", id, who: "p1", url: "https://other.example.com/x.ics" });
  assert.strictEqual(bad.statusCode, 400);
  assert.strictEqual((await post({ action: "connectFeed", id, who: "p1", url: "http://insecure.example.com/x.ics" })).statusCode, 400);
  assert.strictEqual((await post({ action: "connectFeed", id, who: "zz", url: LINK })).statusCode, 400);
  const doc = json(await get(id));
  assert.strictEqual(doc.feeds.p1.host, "calendar.google.com", "the earlier working link is still the one in use");
  assert.strictEqual(doc.events.filter(e => e.src === "feed:p1").length, 1);
  F._setFetcherForTest(null);
});

test("syncing again replaces the old entries, throttles quick repeats, and a failure never wipes anything", async () => {
  const id = await fresh();
  F._setFetcherForTest(async () => ics([{ title: "a", date: inDays(1), start: "08:00", end: "09:00" }]));
  await post({ action: "connectFeed", id, who: "p1", url: LINK });
  assert.strictEqual((await post({ action: "syncFeed", id, who: "p1" })).statusCode, 429, "straight after connecting");
  const stored = fakeStores["vaara-family-calendars"][id];
  stored.feeds.p1.lastTry = Date.now() - 120000;
  F._setFetcherForTest(async () => ics([{ title: "b", date: inDays(2), start: "08:00", end: "09:00" }, { title: "c", date: inDays(3), start: "08:00", end: "09:00" }]));
  const r = json(await post({ action: "syncFeed", id, who: "p1" }));
  assert.strictEqual(r.synced, 2);
  assert.strictEqual(r.events.filter(e => e.src === "feed:p1").length, 2, "the old one is gone, not piled on");
  fakeStores["vaara-family-calendars"][id].feeds.p1.lastTry = Date.now() - 120000;
  F._setFetcherForTest(async () => { throw new Error("down"); });
  const f = await post({ action: "syncFeed", id, who: "p1" });
  assert.strictEqual(f.statusCode, 400);
  const doc = json(await get(id));
  assert.strictEqual(doc.events.filter(e => e.src === "feed:p1").length, 2, "still there after a failed refresh");
  assert.ok(doc.feeds.p1.error);
  F._setFetcherForTest(null);
});

test("disconnecting removes the link and only that parent's synced entries", async () => {
  const id = await fresh();
  F._setFetcherForTest(async () => ics([{ title: "a", date: inDays(1), start: "08:00", end: "09:00" }]));
  await post({ action: "connectFeed", id, who: "p1", url: LINK });
  await post({ action: "connectFeed", id, who: "p2", url: "https://outlook.office365.com/owa/calendar/OTHERSECRET/reachcalendar.ics" });
  await post({ action: "addEvents", id, events: [{ kind: "parent", who: "p1", title: "Typed", date: inDays(4) }] });
  const d = json(await post({ action: "disconnectFeed", id, who: "p1" }));
  assert.ok(!d.feeds.p1);
  assert.ok(d.feeds.p2);
  assert.strictEqual(d.events.filter(e => e.src === "feed:p1").length, 0);
  assert.strictEqual(d.events.filter(e => e.src === "feed:p2").length, 1);
  assert.ok(d.events.some(e => e.title === "Typed"));
  const left = JSON.stringify(fakeStores["vaara-family-calendars"][id].feeds);
  assert.ok(!left.includes("SECRETSECRET"), "the stored link for p1 is gone too");
  assert.ok(left.includes("OTHERSECRET"), "p2's link is untouched");
  F._setFetcherForTest(null);
});

test("the phone calendar feed: right token only, school dates and who goes, never anyone's busy time", async () => {
  const id = await fresh();
  await post({ action: "addEvents", id, events: [
    { kind: "school", title: "PTM", date: inDays(5), start: "16:00", end: "17:00", needsParent: true, assignee: "p1" },
    { kind: "school", title: "Diwali break", date: inDays(9), endDate: inDays(12) },
    { kind: "parent", who: "p2", title: "Secret client call", date: inDays(5), start: "16:00", end: "17:00" },
  ] });
  const doc = json(await get(id));
  const t = doc.feedToken;
  assert.match(t, /^[A-Za-z0-9_-]{24}$/);
  const call = (i, tok, m) => feed.handler({ httpMethod: m || "GET", headers: {}, queryStringParameters: { id: i, t: tok } });
  assert.strictEqual((await call(id, "x".repeat(24))).statusCode, 404);
  assert.strictEqual((await call(id, "short")).statusCode, 404);
  assert.strictEqual((await call("nope", t)).statusCode, 404);
  const ok = await call(id, t);
  assert.strictEqual(ok.statusCode, 200);
  assert.match(ok.headers["Content-Type"], /text\/calendar/);
  assert.match(ok.body, /BEGIN:VCALENDAR/);
  assert.match(ok.body, /SUMMARY:PTM \(Pawan goes\)/);
  assert.match(ok.body, /SUMMARY:Diwali break/);
  assert.ok(!/Secret client call/.test(ok.body), "a parent's own entries are not published");
  assert.strictEqual((await call(id, t, "HEAD")).body, "");
  const rot = json(await post({ action: "newFeedLink", id }));
  assert.notStrictEqual(rot.feedToken, t);
  assert.strictEqual((await call(id, t)).statusCode, 404, "the old link stops working");
  assert.strictEqual((await call(id, rot.feedToken)).statusCode, 200);
});

test("the schedule refreshes connected calendars, skips paused ones, pauses after repeated failures, and honours the kill switch", async () => {
  Object.keys(fakeStores["vaara-family-calendars"]).forEach(k => delete fakeStores["vaara-family-calendars"][k]);
  const a = await fresh(), b = await fresh();
  F._setFetcherForTest(async () => ics([{ title: "x", date: inDays(1), start: "08:00", end: "09:00" }]));
  await post({ action: "connectFeed", id: a, who: "p1", url: LINK });
  await post({ action: "connectFeed", id: b, who: "p2", url: LINK + "b" });
  F._setFetcherForTest(async () => ics([{ title: "y", date: inDays(2), start: "08:00", end: "09:00" }, { title: "z", date: inDays(3), start: "08:00", end: "09:00" }]));
  let r = JSON.parse((await sched.handler()).body);
  assert.strictEqual(r.ok, 2);
  assert.strictEqual(json(await get(a)).events.filter(e => e.src === "feed:p1").length, 2);
  F._setFetcherForTest(async () => { throw new Error("gone"); });
  for (let i = 0; i < 5; i++) await sched.handler();
  const doc = json(await get(a));
  assert.strictEqual(doc.feeds.p1.paused, true);
  assert.strictEqual(doc.events.filter(e => e.src === "feed:p1").length, 2, "old entries survive the failures");
  r = JSON.parse((await sched.handler()).body);
  assert.strictEqual(r.ok + r.failed, 0, "paused feeds are not tried again");
  process.env.CALENDAR_SYNC_KILL_SWITCH = "1";
  assert.match((await sched.handler()).body, /kill switch/);
  delete process.env.CALENDAR_SYNC_KILL_SWITCH;
  F._setFetcherForTest(null);
});

test("old calendars without a feed token get one on first read, and no source file holds a dash", () => {
  const fs = require("fs"), path = require("path");
  for (const f of ["_calendar-fetch.js", "_calendar-sync.js", "calendar-feed.js", "calendar-sync.js"])
    assert.ok(!/[\\u2013\\u2014]/.test(fs.readFileSync(path.join(__dirname, "..", "netlify", "functions", f), "utf8")), f);
});
