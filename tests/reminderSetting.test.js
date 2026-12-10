// 10 Dec 2026: every reminder fires by the person's own stored setting (days before + time of day). Anyone who never
// set one gets 8:30 PM, the day before. The "tomorrow" / "in N days" words come from the same setting as the send, and
// every send writes one log line. The reported case: a push two evenings before Kriyothsava (Sat 12 Dec) at 7 PM, to
// a phone whose card said 8:30 PM, the day before.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");

const stores = {};
function fakeGetStore({ name }) {
  if (!stores[name]) stores[name] = {};
  const d = stores[name];
  return {
    async get(k) { return d[k] !== undefined ? JSON.parse(JSON.stringify(d[k])) : null; },
    async setJSON(k, v) { d[k] = JSON.parse(JSON.stringify(v)); },
    async delete(k) { delete d[k]; },
    async list() { return { blobs: Object.keys(d).map(key => ({ key })) }; },
  };
}
const pushes = [];
const fakeWebPush = { setVapidDetails() {}, async sendNotification(sub, payload) { pushes.push(Object.assign({ endpoint: sub.endpoint }, JSON.parse(payload))); } };
const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "@netlify/blobs") return { getStore: fakeGetStore };
  if (id === "web-push") return fakeWebPush;
  return orig.apply(this, arguments);
};
const save = require("../netlify/functions/parent-reminder-save.js");
const cron = require("../netlify/functions/parent-reminders.js");
Module.prototype.require = orig;
process.env.VAPID_PUBLIC_KEY = "x"; process.env.VAPID_PRIVATE_KEY = "y";

const KRIYO = "2026-12-12";
const ROTA = { school: "Brahmakamala", proposals: [], days: [], events: [{ date: KRIYO, type: "event", title: "Kriyothsava 2026 - Born to Move" }] };
const sub = (n) => ({ endpoint: "https://push.example/phone-" + n, keys: { p256dh: "a", auth: "b" } });
const ist = (ms) => new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ");

function fresh() {
  stores["vaara-meal-rotas"] = { kvhgc967: JSON.parse(JSON.stringify(ROTA)) };
  stores["vaara-meal-rota-sync"] = {};
  stores["vaara-parent-reminders"] = {};
  stores["vaara-push-subscriptions"] = {};
  pushes.length = 0;
}
async function phone(n, body) {
  await save.handler({ httpMethod: "POST", body: JSON.stringify(Object.assign({ subscription: sub(n), rotaId: "kvhgc967", children: ["Anagha"] }, body)) });
  const key = Object.keys(stores["vaara-parent-reminders"]).find(k => stores["vaara-parent-reminders"][k].sent && !stores["vaara-push-subscriptions"][k]);
  stores["vaara-push-subscriptions"][key] = { subscription: sub(n) };
  return key;
}
// Every hourly run (on the hour, India time) from Tue 8 Dec to Sat 12 Dec morning; returns when each push went.
async function runWeek() {
  const sentAt = [];
  for (let t = Date.parse("2026-12-08T00:00:40+05:30"); t < Date.parse("2026-12-12T08:00:00+05:30"); t += 3600000) {
    const before = pushes.length;
    await cron._runAt(new Date(t));
    for (let i = before; i < pushes.length; i++) sentAt.push({ at: ist(t), push: pushes[i] });
  }
  return sentAt;
}
const quiet = async (fn) => { const log = console.log; const lines = []; console.log = (...a) => lines.push(a.join(" ")); try { await fn(); } finally { console.log = log; } return lines; };

test("the reported case: a phone set to 8:30 PM, the day before, hears about Kriyothsava on Fri 11 Dec after 8:30 PM, never Thu 10 Dec at 7 PM", async () => {
  fresh();
  await phone(1, { v: 2, time: "20:30", leadDays: 1 });
  let sent; await quiet(async () => { sent = await runWeek(); });
  assert.strictEqual(sent.length, 1, "one push");
  assert.strictEqual(sent[0].at, "2026-12-11 21:00", "the first hourly run after 8:30 PM on Fri 11 Dec");
  assert.match(sent[0].push.body, /^Kriyothsava 2026 - Born to Move tomorrow \(Sat 12 Dec\)$/);
});

test("a phone that never set a time or a day gets the default, 8:30 PM the day before", async () => {
  fresh();
  await phone(2, { v: 2 }); // today's page sends nothing it did not choose
  const r = Object.values(stores["vaara-parent-reminders"])[0];
  assert.strictEqual(r.time, null); assert.strictEqual(r.leadDays, null);
  assert.strictEqual(r.timeSet, false); assert.strictEqual(r.leadSet, false);
  assert.deepStrictEqual(cron.settingOf(r), { leadDays: 1, time: "20:30", source: "default" });
  let sent; await quiet(async () => { sent = await runWeek(); });
  assert.deepStrictEqual(sent.map(s => s.at), ["2026-12-11 21:00"]);
  assert.match(sent[0].push.body, /tomorrow \(Sat 12 Dec\)/);
});

test("a record the old page filled in by itself (7 PM, 2 days before, no marks) is treated as never set", async () => {
  fresh();
  await phone(3, { time: "19:00", leadDays: 2 }); // an older page, still open on a phone, always sent both
  const r = Object.values(stores["vaara-parent-reminders"])[0];
  assert.strictEqual(r.timeSet, undefined, "an old page's save carries no marks");
  let sent; await quiet(async () => { sent = await runWeek(); });
  assert.deepStrictEqual(sent.map(s => s.at), ["2026-12-11 21:00"], "not Thu 10 Dec at 7 PM, which is what went out before");
});

test("a person's own setting wins, and the words always match the day it goes", async () => {
  for (const [time, lead, at, words] of [
    ["18:00", 3, "2026-12-09 18:00", "in 3 days"],
    ["19:00", 2, "2026-12-10 19:00", "in 2 days"],
    ["21:00", 1, "2026-12-11 21:00", "tomorrow"],
    ["07:00", 0, "2026-12-12 07:00", "today"],
  ]) {
    fresh();
    await phone(4, { v: 2, time, leadDays: lead });
    let sent; await quiet(async () => { sent = await runWeek(); });
    assert.deepStrictEqual(sent.map(s => s.at), [at], time + ", " + lead + " days before");
    assert.match(sent[0].push.body, new RegExp("Kriyothsava 2026 - Born to Move " + words + " \\(Sat 12 Dec\\)"));
  }
});

test("an older record with a real choice (not the old filler) keeps it", async () => {
  fresh();
  await phone(5, { time: "20:00", leadDays: 3 });
  let sent; await quiet(async () => { sent = await runWeek(); });
  assert.deepStrictEqual(sent.map(s => s.at), ["2026-12-09 20:00"]);
  assert.match(sent[0].push.body, /in 3 days/);
});

test("two phones, two settings: each gets its own", async () => {
  fresh();
  await phone(6, { v: 2, time: "20:30", leadDays: 1 });
  await phone(7, { v: 2, time: "19:00", leadDays: 2 });
  let sent; await quiet(async () => { sent = await runWeek(); });
  const by = Object.fromEntries(sent.map(s => [s.push.endpoint.slice(-7), s.at]));
  assert.deepStrictEqual(by, { "phone-6": "2026-12-11 21:00", "phone-7": "2026-12-10 19:00" });
});

test("every send writes one log line: event, event date, setting used, computed send time, actual send time, subscription id", async () => {
  fresh();
  const key = await phone(8, { v: 2, time: "20:30", leadDays: 1 });
  const lines = await quiet(() => runWeek());
  const sends = lines.filter(l => l.indexOf("Reminder sent: ") === 0).map(l => JSON.parse(l.slice("Reminder sent: ".length)));
  assert.strictEqual(sends.length, 1);
  const L = sends[0];
  assert.strictEqual(L.event, "Kriyothsava 2026 - Born to Move");
  assert.strictEqual(L.eventDate, KRIYO);
  assert.strictEqual(L.setting, "1 day(s) before at 20:30 (own)");
  assert.strictEqual(L.computedSendTime, "2026-12-11 20:30 IST");
  assert.match(L.actualSendTime, /^\d{4}-\d\d-\d\d \d\d:\d\d IST$/);
  assert.strictEqual(L.runFor, "2026-12-11 21:00 IST");
  assert.strictEqual(L.subscription, key);
  assert.ok(!lines.some(l => /Reminder sent/.test(l) && /Anagha/.test(l)), "no child's name for a class event line");
});

test("the default is 8:30 PM, the day before, in one place each on the server and the page", () => {
  assert.strictEqual(cron.DEFAULT_TIME, "20:30");
  assert.strictEqual(cron.DEFAULT_LEAD, 1);
  const page = require("fs").readFileSync(require("path").join(__dirname, "..", "meal-rota.html"), "utf8");
  assert.match(page, /var DEFAULT_TIME = "20:30", DEFAULT_LEAD = 1;/);
  assert.ok(!/localStorage\.setItem\("vaara-notify-time", "19:00"\)/.test(page), "a new sign-up is no longer filled in with 7 PM");
});
