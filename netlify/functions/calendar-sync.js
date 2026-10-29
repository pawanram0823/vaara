"use strict";
// Scheduled (see netlify.toml): refreshes every connected parent calendar so
// busy time stays current without anyone pressing a button. Works through the
// calendars that have a link, oldest sync first, and stops before the function
// time limit; whatever is left is picked up on the next run.
// Stop instantly, no deploy: set CALENDAR_SYNC_KILL_SWITCH=1 on Netlify.
const { getStore } = require("@netlify/blobs");
const cal = require("../../calendar-core.js");
const sync = require("./_calendar-sync");

const BUDGET_MS = 20000;

exports.handler = async function () {
  if (process.env.CALENDAR_SYNC_KILL_SWITCH === "1") return { statusCode: 200, body: JSON.stringify({ skipped: "kill switch" }) };
  const started = Date.now();
  const s = getStore({ name: "vaara-family-calendars", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
  const { blobs } = await s.list();
  const due = [];
  for (const b of blobs || []) {
    if (Date.now() - started > BUDGET_MS) break;
    const doc = await s.get(b.key, { type: "json" });
    if (!doc || !doc.feeds) continue;
    for (const who of cal.MEMBERS) {
      const f = doc.feeds[who];
      if (f && f.url && !f.paused) due.push({ key: b.key, who, last: f.lastTry || 0 });
    }
  }
  due.sort((a, b) => a.last - b.last);
  let ok = 0, failed = 0, left = 0;
  for (const d of due) {
    if (Date.now() - started > BUDGET_MS) { left++; continue; }
    const doc = await s.get(d.key, { type: "json" }); // fresh copy: a parent may have edited since the scan
    if (!doc || !doc.feeds || !doc.feeds[d.who]) continue;
    const r = await sync.syncFeed(doc, d.who, Date.now(), { force: true });
    doc.updatedAt = Date.now();
    await s.setJSON(d.key, doc);
    if (r.ok) ok++; else failed++;
  }
  return { statusCode: 200, body: JSON.stringify({ ok, failed, left }) };
};
