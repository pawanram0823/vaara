"use strict";
// Lets the calendar page read a school's Google Sheet from a pasted link.
// The browser cannot fetch Google's export itself (cross-origin), so this does it
// and hands the file back. Nothing is stored. The page turns the file into text
// and the existing reader (calendar-parse) does the rest, with the parent
// checking every entry before it is saved.
//
// POST { url } -> { data: <base64 .xlsx> } or { error: "bad_link" | "private" | "too_big" | "timeout" | "unreachable" | "slow_down" | "switched_off" }
const allowedOrigins = require("./_allowed-origins");
const { fetchSheet } = require("./_sheet-fetch");

const hits = new Map(); // best effort per instance, same caveat as calendar-parse
function tooMany(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < 3600000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 500) hits.clear();
  return recent.length > 20;
}
function reply(code, obj) {
  return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) };
}

exports.handler = async (event) => {
  const h = event.headers || {};
  const origin = h.origin || h.Origin || "";
  const localOk = /^http:\/\/localhost(:\d+)?$/.test(origin);
  if (origin && !localOk && !allowedOrigins.includes(origin)) return reply(403, { error: "origin_not_allowed" });
  if (event.httpMethod !== "POST") return reply(405, { error: "post_only" });
  if (process.env.CALENDAR_PARSE_KILL_SWITCH === "1") return reply(200, { error: "switched_off" });

  let body = {};
  try { body = JSON.parse(event.body || "{}"); } catch (e) { return reply(400, { error: "bad_json" }); }

  const ip = h["x-nf-client-connection-ip"] || h["x-forwarded-for"] || "unknown";
  if (tooMany(ip)) return reply(200, { error: "slow_down" });

  const got = await fetchSheet(body.url);
  if (got.error) { console.log("calendar-sheet failed: " + got.error); return reply(200, { error: got.error }); } // reason code only, never the link
  return reply(200, { data: got.data.toString("base64") });
};

exports._resetLimitForTest = () => hits.clear();
