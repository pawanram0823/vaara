"use strict";
// Scheduled (see netlify.toml): watches the school's meals sheet and makes the class page follow it,
// so nobody has to tap Update. The sheet decides who has each day from today on; days two families
// swapped, and past days, are kept. Every change is written to a log you can read at /parentplanner-sync.
//
// Safety, because the sheet belongs to the school and can be edited at any time:
//   - if one check would move more than MAX_CHANGES days, nothing is applied; it is held and shown in the log
//   - a sheet that cannot be read, or reads as empty, changes nothing
//   - it never removes a day, and never touches a swapped or past day
// Stop instantly, no deploy: set MEAL_ROTA_SYNC_KILL_SWITCH=1 in Netlify env.
const { getStore } = require("@netlify/blobs");
const { fetchCsvTab } = require("./_sheet-fetch.js");
const C = require("../../calendar-core.js");
const meal = require("./meal-rota.js");

// One entry per class that has its own school sheet. Add a month's tab here (name and gid) to watch it.
const CLASSES = [
  {
    id: "kvhgc967", name: "Brahmakamala", sheet: "1jl_F4Z97mMviV44Y466X4h5GDSy8nO0-6YR5L6FSxSc",
    tabs: [{ name: "Nov 2026", gid: "1130006775" }, { name: "Dec 2026", gid: "1095098459" }],
  },
  {
    id: "4y97jjqg", name: "Paarijatha", sheet: "1lAMbv0VJNtFLarAgqHWWkcU9XMHXLzvM4TNtx-Gcz1M",
    tabs: [{ name: "Nov 2026", gid: "1370165814" }, { name: "Dec 2026", gid: "1381993567" }],
  },
];
const MAX_CHANGES = 8;
const MAX_LOG = 60;
const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function csv(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cur); cur = ""; }
    else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else if (ch !== "\r") cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

function syncStore() { return getStore({ name: "vaara-meal-rota-sync", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN }); }
function rotaStore() { return getStore({ name: "vaara-meal-rotas", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN }); }

// Reads the watched tabs of one class into the day list the app stores. Returns { days } or { error }.
async function readSheet(cls) {
  const sheets = [];
  for (const t of cls.tabs) {
    const got = await fetchCsvTab(cls.sheet, t.gid);
    if (got.error) return { error: "could not read " + t.name + " (" + got.error + ")" };
    sheets.push({ name: t.name, rows: csv(got.text) });
  }
  const today = meal._istToday();
  const r = C.parseRoster(sheets, "x", today);
  const days = (r.roster || []).map(x => ({
    date: x.date, child: String(x.name || "").trim(), weekday: WD[new Date(x.date + "T00:00:00Z").getUTCDay()],
    meals: x.meals, groceries: x.what || "",
  }));
  if (!days.length) return { error: "the sheet read as empty" };
  return { days };
}

async function run(opts) {
  const o = opts || {};
  const st = (await syncStore().get("state", { type: "json" }).catch(() => null)) || { log: [] };
  if (!Array.isArray(st.log)) st.log = [];
  st.lastRun = Date.now();
  const results = [];
  for (const cls of CLASSES) {
    const read = await readSheet(cls);
    if (read.error) { results.push(cls.name + ": " + read.error); continue; }
    const rs = rotaStore();
    const rota = await rs.get(cls.id, { type: "json" });
    if (!rota || !Array.isArray(rota.days)) { results.push(cls.name + ": class page not found"); continue; }
    if (!Array.isArray(rota.proposals)) rota.proposals = [];
    // work on a copy first, so a held change leaves the stored page exactly as it was
    const trial = JSON.parse(JSON.stringify(rota));
    const fresh = meal._cleanDays(read.days);
    const res = meal._reconcileDays(trial, fresh);
    if (res.changes.length > MAX_CHANGES) {
      st.held = { count: res.changes.length, at: Date.now() };
      results.push(cls.name + ": held " + res.changes.length + " changes, too many at once");
      continue;
    }
    st.held = null;
    if (res.changes.length || res.added) {
      await rs.setJSON(cls.id, trial);
      for (const c of res.changes) st.log.push({ at: Date.now(), cls: cls.name, date: c.date, from: c.from, to: c.to });
      st.log = st.log.slice(-MAX_LOG);
      results.push(cls.name + ": " + res.changes.length + " family changes, " + res.added + " days added");
    } else {
      results.push(cls.name + ": no changes");
    }
  }
  st.lastResult = results.join("; ");
  await syncStore().setJSON("state", st);
  return st;
}

exports.handler = async function () {
  if (process.env.MEAL_ROTA_SYNC_KILL_SWITCH === "1") return { statusCode: 200, body: JSON.stringify({ skipped: "kill switch" }) };
  // Carpool records are deleted after their event here, so carpool needs no schedule of its own.
  try { await require("./carpool.js").purge(); } catch (e) { console.log("carpool purge failed: " + (e && e.message)); }
  // and the carpool's one reminder the evening before its event goes out from here too.
  try { await require("./carpool.js").rideReminder(); } catch (e) { console.log("carpool reminder failed: " + (e && e.message)); }
  try {
    const st = await run();
    return { statusCode: 200, body: JSON.stringify({ ok: true, result: st.lastResult }) };
  } catch (e) {
    console.log("meal-rota-sync failed: " + (e && e.message));
    return { statusCode: 200, body: JSON.stringify({ ok: false }) };
  }
};
exports._run = run;
exports._csv = csv;
