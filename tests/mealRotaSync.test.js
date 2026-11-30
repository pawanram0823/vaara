// The school sheet watcher: the class page follows the school's meals sheet on its own.
// Blobs and the sheet read are fakes; no network. Proven here: a change in the sheet reaches the page,
// swapped and past days are kept, a suspicious pile of changes is held, an unreadable sheet changes
// nothing, and every change is written to a log you can read.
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
const sync = require("../netlify/functions/meal-rota-sync.js");
const rota = require("../netlify/functions/meal-rota.js");
const sheetFetch = require("../netlify/functions/_sheet-fetch.js");
Module.prototype.require = originalRequire;

const q = v => /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
function tabCsv(title, rows) {
  return [[title, "", "Children House Communal Meal"], ["Date", "Name of the Child", "Contribution of Veggies/Fruits/Seeds etc", "Days", "No of Meals to be sent"]]
    .concat(rows).map(r => r.map(q).join(",")).join("\n") + "\n";
}
const NOV = tabCsv("Nov", [["30", "Samvid", "rice - 1 kg", "Monday", "29"]]);
const DEC = tabCsv("Dec-26", [
  ["1", "Vaanya", "carrot - 2", "Tuesday", "32"],
  ["2", "Taarush", "potato - 3", "Wednesday", "32"],
  ["16", "Anagha", "large potatoes-3, Ajwain 50gms", "Wednesday", "32"],
  ["21", "Farah", "beans - 1/4 kg", "Monday", "32"],
]);
let sheetReply = { nov: NOV, dec: DEC };
sheetFetch._setFetcherForTest(async (url) => {
  const body = /gid=1130006775/.test(url) ? sheetReply.nov : /gid=1095098459/.test(url) ? sheetReply.dec
    : /gid=1370165814/.test(url) ? sheetReply.pNov : /gid=1381993567/.test(url) ? sheetReply.pDec : "";
  return Buffer.from(body, "utf8");
});

async function withClock(iso, fn) {
  const realNow = Date.now, t = new Date(iso).getTime();
  Date.now = () => t;
  try { return await fn(); } finally { Date.now = realNow; }
}
const day = (date, child, extra) => Object.assign({ date, child, original: child, weekday: "x", meals: 32, groceries: "", swapped: false }, extra || {});
function reset(days) {
  fakeStores["vaara-meal-rotas"] = { kvhgc967: { school: "Brahmakamala", proposals: [], events: [], createdAt: 1, days } };
  fakeStores["vaara-meal-rota-sync"] = {};
  sheetReply = { nov: NOV, dec: DEC, pNov: NOV, pDec: tabCsv("Dec-26", [["1", "Pranit", "rice", "Tuesday", "30"], ["14", "Ayra", "flowers", "Monday", "30"], ["18", "Inara", "beans", "Friday", "30"]]) };
}
const stored = (date) => fakeStores["vaara-meal-rotas"].kvhgc967.days.find(d => d.date === date);

test("a change in the school sheet reaches the class page; swapped and past days are kept; it is logged", async () => {
  await withClock("2026-11-27T06:00:00Z", async () => {
    reset([
      day("2026-11-30", "Samvid"),
      day("2026-12-01", "Annokhi"),                      // the school moved this family
      day("2026-12-02", "Somebody Else", { swapped: true }), // two families traded it
      day("2026-12-16", "Farah"),                        // Anagha's day in the sheet
      day("2026-12-21", "Simar"),
    ]);
    const st = await sync._run();
    assert.strictEqual(stored("2026-12-01").child, "Vaanya");
    assert.strictEqual(stored("2026-12-16").child, "Anagha");
    assert.strictEqual(stored("2026-12-21").child, "Farah");
    assert.strictEqual(stored("2026-12-02").child, "Somebody Else", "a swapped day is left alone");
    assert.strictEqual(stored("2026-12-16").groceries, "large potatoes-3, Ajwain 50gms", "and the family's own list comes with it");
    assert.deepStrictEqual(st.log.map(c => c.date + " " + c.from + ">" + c.to), ["2026-12-01 Annokhi>Vaanya", "2026-12-16 Farah>Anagha", "2026-12-21 Simar>Farah"]);
    assert.match(st.lastResult, /3 family changes/);
    // a second look with nothing new changes nothing and logs nothing more
    const again = await sync._run();
    assert.strictEqual(again.log.length, 3);
    assert.match(again.lastResult, /no changes/);
  });
});

test("too many changes at once are held, not applied", async () => {
  await withClock("2026-11-27T06:00:00Z", async () => {
    const dates = []; for (let i = 1; i <= 12; i++) dates.push("2026-12-" + String(i).padStart(2, "0"));
    sheetReply.dec = tabCsv("Dec-26", dates.map((d, i) => [String(i + 1), "Family" + i, "", ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(d + "T00:00:00Z").getUTCDay()], "32"]));
    fakeStores["vaara-meal-rotas"] = { kvhgc967: { school: "Brahmakamala", proposals: [], events: [], createdAt: 1, days: dates.map(d => day(d, "Old" + d)) } };
    fakeStores["vaara-meal-rota-sync"] = {};
    const st = await sync._run();
    assert.ok(st.held && st.held.count === 12, "held with the count");
    assert.strictEqual(stored("2026-12-01").child, "Old2026-12-01", "the class page is untouched");
    assert.strictEqual(st.log.length, 0);
    assert.match(st.lastResult, /held 12 changes/);
  });
});

test("a sheet that cannot be read, or reads as empty, changes nothing", async () => {
  await withClock("2026-11-27T06:00:00Z", async () => {
    reset([day("2026-12-01", "Annokhi")]);
    sheetReply.dec = "<html>Sign in to continue</html>";
    let st = await sync._run();
    assert.match(st.lastResult, /could not read Dec 2026 \(private\)/);
    assert.strictEqual(stored("2026-12-01").child, "Annokhi");
    sheetReply = { nov: "Date,Name\n", dec: "Date,Name\n" };
    st = await sync._run();
    assert.match(st.lastResult, /empty/);
    assert.strictEqual(stored("2026-12-01").child, "Annokhi");
  });
});

test("the log is readable at /parentplanner-sync and the kill switch stops the watcher", async () => {
  process.env.ROTA_OWNER_KEY = "sync-test-owner-key-0123456789"; // the log is owner only
  await withClock("2026-11-27T06:00:00Z", async () => {
    reset([day("2026-12-16", "Farah")]);
    await sync._run();
    const r = await rota.handler({ httpMethod: "GET", headers: { "x-owner-key": "sync-test-owner-key-0123456789" }, queryStringParameters: { sync: "1" } });
    assert.strictEqual(r.statusCode, 200);
    assert.match(r.body, /2026-12-16  Farah -> Anagha/);
    assert.match(r.body, /MEAL_ROTA_SYNC_KILL_SWITCH=1/);
    assert.ok(!/[–—]/.test(r.body), "no dashes");
    reset([day("2026-12-16", "Farah")]);
    process.env.MEAL_ROTA_SYNC_KILL_SWITCH = "1";
    try { await sync.handler(); } finally { delete process.env.MEAL_ROTA_SYNC_KILL_SWITCH; }
    assert.strictEqual(stored("2026-12-16").child, "Farah", "switched off: nothing changed");
  });
});

test("Paarijatha is watched too: its own sheet, its own page; a swap made in the app is kept", async () => {
  await withClock("2026-11-27T06:00:00Z", async () => {
    reset([day("2026-12-16", "Farah")]);
    fakeStores["vaara-meal-rotas"]["4y97jjqg"] = { school: "Paarijatha", proposals: [], events: [], createdAt: 1, days: [
      day("2026-12-01", "Old Pranit"),                                   // the sheet says Pranit
      day("2026-12-14", "Inara", { swapped: true, original: "Ayra" }),    // swapped in the app, so the sheet's Ayra does not win
      day("2026-12-18", "Ayra", { swapped: true, original: "Inara" }),
    ] };
    const st = await sync._run();
    const p = d => fakeStores["vaara-meal-rotas"]["4y97jjqg"].days.find(x => x.date === d);
    assert.strictEqual(p("2026-12-01").child, "Pranit");
    assert.strictEqual(p("2026-12-14").child, "Inara", "the swap is kept");
    assert.strictEqual(p("2026-12-18").child, "Ayra", "the swap is kept");
    assert.strictEqual(stored("2026-12-16").child, "Anagha", "Brahmakamala is handled in the same run");
    assert.match(st.lastResult, /Paarijatha: 1 family changes/);
  });
});
