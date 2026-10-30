"use strict";
// The family calendar as a calendar feed, so the school's dates and "who goes"
// show up inside each parent's own phone calendar (Google, Apple, Outlook all
// can subscribe to a link). Read only. Calendar apps send no Origin header, so
// the key here is the long random token in the link, separate from the main
// calendar link: sharing this one cannot change anything.
//
// GET /cal/<id>/<token>/vaara.ics  (rewritten to this function, see netlify.toml)
const crypto = require("crypto");
const { getStore } = require("@netlify/blobs");
const cal = require("../../calendar-core.js");

const ID_RE = /^[a-z0-9]{12}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;

function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function plain(code, text) { return { statusCode: code, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: text }; }

exports.handler = async function (event) {
  if (event.httpMethod !== "GET" && event.httpMethod !== "HEAD") return plain(405, "Method not allowed");
  const q = event.queryStringParameters || {};
  const id = String(q.id || ""), t = String(q.t || "");
  if (!ID_RE.test(id) || !TOKEN_RE.test(t)) return plain(404, "Not found");
  try {
    const s = getStore({ name: "vaara-family-calendars", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
    const doc = await s.get(id, { type: "json" });
    if (!doc || !doc.feedToken || !same(doc.feedToken, t)) return plain(404, "Not found");
    const events = (Array.isArray(doc.events) ? doc.events : []).map(cal.sanitizeEvent).filter(Boolean);
    const name = (doc.child ? doc.child + "'s school" : "Family") + " (Vaara)";
    const body = cal.toICS(events, doc.names || {}, name, undefined, doc.people);
    return { statusCode: 200, headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "public, max-age=900", "Content-Disposition": 'inline; filename="vaara.ics"' }, body: event.httpMethod === "HEAD" ? "" : body };
  } catch (e) {
    return plain(500, "Something went wrong");
  }
};
