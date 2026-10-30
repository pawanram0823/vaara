"use strict";
// The week's message, in the language the helper at home reads.
// POST { text, lang: "hi" | "kn" | "ta" | "ml" } -> { text } or { error }.
// The text is the family's own week (titles and times). Nothing is stored or logged.
const allowedOrigins = require("./_allowed-origins");
const sarvam = require("./_sarvam");

const hits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < 3600000);
  recent.push(now); hits.set(ip, recent);
  if (hits.size > 500) hits.clear();
  return recent.length > 30;
}
function reply(code, obj) { return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) }; }

exports.handler = async (event) => {
  const h = event.headers || {};
  const origin = h.origin || h.Origin || "";
  const localOk = /^http:\/\/localhost(:\d+)?$/.test(origin);
  if (origin && !localOk && !allowedOrigins.includes(origin)) return reply(403, { error: "origin_not_allowed" });
  if (event.httpMethod !== "POST") return reply(405, { error: "post_only" });
  if (process.env.CALENDAR_PARSE_KILL_SWITCH === "1") return reply(200, { error: "switched_off" });
  if (!sarvam.configured()) return reply(200, { error: "not_configured" });
  let body = {};
  try { body = JSON.parse(event.body || "{}"); } catch (e) { return reply(400, { error: "bad_json" }); }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return reply(200, { error: "empty" });
  if (text.length > 6000) return reply(200, { error: "too_long" });
  if (!["hi", "kn", "ta", "ml"].includes(body.lang)) return reply(200, { error: "bad_lang" });
  const ip = h["x-nf-client-connection-ip"] || h["x-forwarded-for"] || "unknown";
  if (tooMany(ip)) return reply(200, { error: "slow_down" });
  const r = await sarvam.translate(text, body.lang);
  if (r.error) { console.log("calendar-translate failed: " + r.error + (r.status ? " " + r.status : "")); return reply(200, { error: r.error }); }
  return reply(200, { text: r.text });
};
exports._resetLimitForTest = () => hits.clear();
