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
  await post({ rotaId: "classA", children: ["Meera"], time: hhmm, leadDays: 2, v: 2 });
  await post({ rotaId: "classB", children: ["Aarav"], time: hhmm, leadDays: 2, v: 2 });
  stores["vaara-push-subscriptions"] = {}; const key = Object.keys(recs())[0];
  stores["vaara-push-subscriptions"][key] = { subscription: sub };
  pushes.length = 0;
  const r1 = JSON.parse((await cron.handler()).body);
  assert.strictEqual(r1.sent, 1, "one push for the phone");
  assert.strictEqual(pushes.length, 1);
  assert.match(pushes[0].body, /Meera's communal meal day/);
  assert.match(pushes[0].body, /Aarav's communal meal day/);
  assert.strictEqual((pushes[0].body.match(/Half day/g) || []).length, 1, "the shared half day is said once");
  assert.strictEqual(pushes[0].url, "/parentplanner?from=reminder&go=yourday", "a meal-day reminder opens the family's own day, with its grocery list");
  const r2 = JSON.parse((await cron.handler()).body);
  assert.strictEqual(r2.sent, 0, "already sent, not sent again");
  assert.strictEqual(pushes.length, 1);
});

test("an older record with one class and no classes list still gets its reminders", async () => {
  const { date, minutes } = nowIst();
  const hhmm = String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
  // 3 days: an unmarked 2 is what the old page filled in by itself, which now counts as never set (see below).
  const target = cron.addDaysISO(date, 3);
  stores["vaara-meal-rotas"] = { classA: { school: "A", proposals: [], events: [], days: [{ date: target, child: "Meera", original: "Meera", weekday: "Wed", meals: 30, groceries: "" }] } };
  stores["vaara-parent-reminders"] = { "anon-old": { key: "anon-old", children: ["Meera"], time: hhmm, leadDays: 3, rotaId: "classA", sent: {} } };
  stores["vaara-push-subscriptions"] = { "anon-old": { subscription: sub } };
  pushes.length = 0;
  const r = JSON.parse((await cron.handler()).body);
  assert.strictEqual(r.sent, 1);
  assert.match(pushes[0].body, /Meera's communal meal day/);
});

// ---- 30 Nov 2026: what to be reminded about, the missed half days, stand-ups, swaps within the hour ----
const at = (iso) => new Date(iso); // a moment, as UTC
function hhmmOf(now) { const { minutes } = cron.istParts(now); return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0"); }
const ROTA = (target) => ({ school: "Brahmakamala", proposals: [], days: [{ date: target, child: "Anagha", original: "Anagha", weekday: "Fri", meals: 32, groceries: "Rice" }],
  events: [
    { date: target, type: "event", half: true, title: "Community Service Day" },
    { date: target, type: "event", title: "Kriyothsava 2026" },
    { date: target, type: "meeting", title: "PTM", tentative: true },
    { date: target, type: "event", title: "Regular working day" },
  ] });

test("all school dates: meal day, the half day listed as an event, PTM, class events and the stand-up; ordinary days never", () => {
  const now = at("2026-12-09T13:30:00Z"); // 7 pm India time on 9 Dec
  const target = cron.addDaysISO(cron.istParts(now).date, 1);
  const standups = [{ kind: "standup", date: target, slots: [{ name: "Anagha", start: "2:45 PM" }, { name: "Liya", start: "3:00 PM" }] }];
  const { lines } = cron.buildReminders({ children: ["Anagha"], leadDays: 1, time: "19:00" }, ROTA(target), now, "", { standups });
  const all = lines.join("\n");
  assert.match(all, /Anagha's communal meal day tomorrow \(Thu 10 Dec\)\. Bring: Rice/);
  assert.match(all, /Half day tomorrow \(Thu 10 Dec\): Community Service Day\. Pick up at 11:30\./, "a half day listed as an event is no longer missed");
  assert.match(all, /Kriyothsava 2026 tomorrow/);
  assert.match(all, /PTM tomorrow \(Thu 10 Dec\) Date may change\./);
  assert.match(all, /Anagha's stand-up tomorrow \(Thu 10 Dec\), 2:45 PM\./);
  assert.ok(!/Liya/.test(all), "another child's slot is not this family's business");
  assert.ok(!/Regular working day/.test(all));
  assert.ok(!/[–—]/.test(all), "no dashes");
});

test("Kriyothsava is over: the school's 'Kriyothsava / Family Photo' on 19 Dec is reminded as Family Photo", () => {
  const now = at("2026-12-18T15:00:00Z"); // 8:30 pm India time on 18 Dec
  const target = cron.addDaysISO(cron.istParts(now).date, 1);
  const rota = { school: "Paarijatha", proposals: [], days: [], events: [{ date: target, type: "event", title: "Kriyothsava / Family Photo" }] };
  const { lines } = cron.buildReminders({ children: ["Anagha"], leadDays: 1, time: "20:30" }, rota, now, "", {});
  const all = lines.join("\n");
  assert.match(all, /^Family Photo tomorrow \(Sat 19 Dec\)/m, all);
  assert.ok(!/Kriyothsava/i.test(all), all);
  assert.strictEqual(rota.events[0].title, "Kriyothsava / Family Photo", "the stored class data is not changed");
});

test("only the essentials: meal day and no-school days, nothing else", () => {
  const now = at("2026-12-09T13:30:00Z");
  const target = cron.addDaysISO(cron.istParts(now).date, 1);
  const standups = [{ kind: "standup", date: target, slots: [{ name: "Anagha", start: "2:45 PM" }] }];
  const { lines } = cron.buildReminders({ children: ["Anagha"], leadDays: 1, scope: "essentials" }, ROTA(target), now, "", { standups });
  const all = lines.join("\n");
  assert.match(all, /communal meal day/);
  assert.match(all, /Half day tomorrow/);
  assert.ok(!/Kriyothsava|PTM|stand-up/.test(all), all);
});

test("the choice is saved with the phone's reminders, and a phone that never chose gets all school dates", async () => {
  stores["vaara-parent-reminders"] = {};
  await post({ rotaId: "kvhgc967", children: ["Anagha"], time: "19:00", leadDays: 1 });
  assert.strictEqual(Object.values(recs())[0].scope, "all");
  await post({ rotaId: "kvhgc967", children: ["Anagha"], time: "19:00", leadDays: 1, scope: "essentials" });
  assert.strictEqual(Object.values(recs())[0].scope, "essentials");
});

test("the job reads stand-ups from the school's sheets and puts this family's slot in the evening message", async () => {
  const now = at("2026-12-06T13:30:00Z"); // Sun 6 Dec, 7 pm India time; Mon 7 Dec is the target
  stores["vaara-meal-rotas"] = { kvhgc967: { school: "Brahmakamala", proposals: [], events: [], days: [] } };
  stores["vaara-meal-rota-sync"] = {};
  stores["vaara-parent-reminders"] = {};
  stores["vaara-push-subscriptions"] = {};
  await post({ rotaId: "kvhgc967", children: ["Anagha"], time: hhmmOf(now), leadDays: 1, v: 2 });
  const key = Object.keys(recs())[0];
  stores["vaara-push-subscriptions"][key] = { subscription: sub };
  const reads = [];
  cron._setSheetReaderForTest(async (id, gid) => {
    reads.push(gid);
    if (gid === "852403132") return [["Date", "Time Slot", "Name"], ["Dec 7th", "2:45 PM to 2:55 PM", "anagha ram"], ["Dec 7th", "3:00 PM to 3:10 PM", ""]];
    return null;
  });
  pushes.length = 0;
  await cron._runAt(now);
  assert.strictEqual(pushes.length, 1);
  assert.match(pushes[0].body, /Anagha's stand-up tomorrow \(Mon 7 Dec\), 2:45 PM\./);
  assert.ok(!/Ram/.test(pushes[0].body), "first names only");
  assert.strictEqual(pushes[0].url, "/parentplanner?from=reminder", "a reminder with no meal day opens the page, counted as from a reminder");
  const n = reads.length;
  await cron._runAt(new Date(now.getTime() + 15 * 60000));
  assert.strictEqual(reads.length, n, "the sheets are read at most once an hour");
  cron._setSheetReaderForTest(null);
});

test("a swap request goes out within the hour whatever the reminder time, but never at night, and only once", async () => {
  stores["vaara-meal-rotas"] = { kvhgc967: { school: "Brahmakamala", events: [], days: [],
    proposals: [{ pid: "p1", aDate: "2026-12-21", aChild: "Farah", bDate: "2026-12-16", bChild: "Anagha", at: 1 }] } };
  stores["vaara-parent-reminders"] = {};
  stores["vaara-push-subscriptions"] = {};
  await post({ rotaId: "kvhgc967", children: ["Anagha"], time: "19:00", leadDays: 1 });
  stores["vaara-push-subscriptions"][Object.keys(recs())[0]] = { subscription: sub };
  pushes.length = 0;
  await cron._runAt(at("2026-12-09T18:00:00Z")); // 11:30 pm India time
  assert.strictEqual(pushes.length, 0, "not at night");
  await cron._runAt(at("2026-12-10T05:30:00Z")); // 11 am India time, far from 7 pm
  assert.strictEqual(pushes.length, 1);
  assert.match(pushes[0].body, /Farah's family asked to swap meal days/);
  await cron._runAt(at("2026-12-10T06:30:00Z")); // the next hourly run
  assert.strictEqual(pushes.length, 1, "sent once");
});

// ---- 3 Dec 2026: the job runs once an hour (on the hour India time) to save Netlify credits ----
test("hourly runs: every time a parent can pick (6:00 AM to 11:30 PM, half hours) is caught by exactly one run, at most 30 minutes late", () => {
  const runs = [];
  for (let h = 0; h < 24; h++) runs.push(new Date(Date.UTC(2026, 11, 8, 18, 30 + h * 60, 40))); // 00:00:40 IST on 9 Dec, then hourly
  for (let m = 6 * 60; m <= 23 * 60 + 30; m += 30) {
    const hhmm = String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
    const hits = runs.filter((r) => cron.inWindow({ time: hhmm, timeSet: true }, r));
    assert.strictEqual(hits.length, 1, hhmm + " is caught by exactly one hourly run");
    const late = (cron.istParts(hits[0]).minutes - m + 1440) % 1440;
    assert.ok(late === 0 || late === 30, hhmm + " lands " + late + " minutes after the chosen time");
  }
});

test("an 11:30 PM parent reminder goes out at the midnight run, once", async () => {
  // 10 Dec 2026: an 11:30 PM, day-before setting belongs to the evening it was set for. The midnight run that sends
  // it (00:00 on 10 Dec) sends the 9 Dec 11:30 PM reminder, about 10 Dec, not one about 11 Dec a day early.
  const send = at("2026-12-09T18:30:40Z"); // 00:00 IST on 10 Dec
  const target = cron.istParts(send).date;
  stores["vaara-meal-rotas"] = { kvhgc967: ROTA(target) };
  stores["vaara-meal-rota-sync"] = {};
  stores["vaara-parent-reminders"] = {};
  stores["vaara-push-subscriptions"] = {};
  await post({ rotaId: "kvhgc967", children: ["Anagha"], time: "23:30", leadDays: 1, scope: "essentials" });
  stores["vaara-push-subscriptions"][Object.keys(recs())[0]] = { subscription: sub };
  pushes.length = 0;
  await cron._runAt(at("2026-12-09T17:30:40Z")); // 23:00 IST, before the time
  assert.strictEqual(pushes.length, 0);
  await cron._runAt(send);
  assert.strictEqual(pushes.length, 1);
  assert.match(pushes[0].body, /Anagha's communal meal day tomorrow/);
  await cron._runAt(at("2026-12-09T19:30:40Z")); // 01:00 IST
  assert.strictEqual(pushes.length, 1, "not again");
});
