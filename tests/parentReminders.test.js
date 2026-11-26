// One phone, a child in each class: reminders must cover both classes in one push, and
// settings saved from the second class must not wipe the first.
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
const fakeWebPush = { setVapidDetails() {}, async sendNotification(sub, payload) { pushes.push(JSON.parse(payload)); } };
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

const sub = { endpoint: "https://push.example/two-classes", keys: { p256dh: "a", auth: "b" } };
const post = body => save.handler({ httpMethod: "POST", body: JSON.stringify(Object.assign({ subscription: sub }, body)) });
const recs = () => stores["vaara-parent-reminders"] || {};
const nowIst = () => cron.istParts(new Date());

test("saving from the second class keeps the first, and clearing one class leaves the other", async () => {
  await post({ rotaId: "classA", children: ["Meera"], time: "19:00", leadDays: 2 });
  await post({ rotaId: "classB", children: ["Aarav"], time: "18:30", leadDays: 1 });
  let r = Object.values(recs())[0];
  assert.deepStrictEqual(r.classes, { classA: ["Meera"], classB: ["Aarav"] });
  assert.strictEqual(r.time, "18:30", "time and lead days are per phone: the latest save wins");
  await post({ rotaId: "classA", children: [] });
  r = Object.values(recs())[0];
  assert.deepStrictEqual(r.classes, { classB: ["Aarav"] });
  await post({ rotaId: "classB", children: [] });
  assert.strictEqual(Object.keys(recs()).length, 0, "no children in any class means no reminder record");
});

test("one push covers a meal day in each class, class-wide lines go once, and nothing is sent twice", async () => {
  const { date, minutes } = nowIst();
  const hhmm = String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
  const target = cron.addDaysISO(date, 2);
  const day = (child) => ({ date: target, child, original: child, weekday: "Wed", meals: 30, groceries: "" });
  stores["vaara-meal-rotas"] = {
    classA: { school: "A", proposals: [], events: [{ date: target, type: "halfday", title: "Half day" }], days: [day("Meera")] },
    classB: { school: "B", proposals: [], events: [{ date: target, type: "halfday", title: "Half day" }], days: [day("Aarav")] },
  };
  stores["vaara-parent-reminders"] = {};
  await post({ rotaId: "classA", children: ["Meera"], time: hhmm, leadDays: 2 });
  await post({ rotaId: "classB", children: ["Aarav"], time: hhmm, leadDays: 2 });
  stores["vaara-push-subscriptions"] = {}; const key = Object.keys(recs())[0];
  stores["vaara-push-subscriptions"][key] = { subscription: sub };
  pushes.length = 0;
  const r1 = JSON.parse((await cron.handler()).body);
  assert.strictEqual(r1.sent, 1, "one push for the phone");
  assert.strictEqual(pushes.length, 1);
  assert.match(pushes[0].body, /Meera's communal meal day/);
  assert.match(pushes[0].body, /Aarav's communal meal day/);
  assert.strictEqual((pushes[0].body.match(/Half day/g) || []).length, 1, "the shared half day is said once");
  const r2 = JSON.parse((await cron.handler()).body);
  assert.strictEqual(r2.sent, 0, "already sent, not sent again");
  assert.strictEqual(pushes.length, 1);
});

test("an older record with one class and no classes list still gets its reminders", async () => {
  const { date, minutes } = nowIst();
  const hhmm = String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
  const target = cron.addDaysISO(date, 2);
  stores["vaara-meal-rotas"] = { classA: { school: "A", proposals: [], events: [], days: [{ date: target, child: "Meera", original: "Meera", weekday: "Wed", meals: 30, groceries: "" }] } };
  stores["vaara-parent-reminders"] = { "anon-old": { key: "anon-old", children: ["Meera"], time: hhmm, leadDays: 2, rotaId: "classA", sent: {} } };
  stores["vaara-push-subscriptions"] = { "anon-old": { subscription: sub } };
  pushes.length = 0;
  const r = JSON.parse((await cron.handler()).body);
  assert.strictEqual(r.sent, 1);
  assert.match(pushes[0].body, /Meera's communal meal day/);
});
