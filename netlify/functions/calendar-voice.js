"use strict";
// A short recording (or a voice note the parent picked) to English text for the calendar's Write box.
// POST { audio: <base64>, mimeType } -> { text } or { error }.
// The page puts the text in the Write box for the parent to check. Nothing is stored and the audio is not kept.
// Sarvam's short-audio limit is about 30 seconds, so the page stops recording before that.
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
const MAX_B64 = 3 * 1024 * 1024; // about 2.2 MB of audio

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
  const b64 = typeof body.audio === "string" ? body.audio : "";
  if (!b64 || !/^[A-Za-z0-9+/=]+$/.test(b64)) return reply(200, { error: "no_audio" });
  if (b64.length > MAX_B64) return reply(200, { error: "too_big" });
  const mime = String(body.mimeType || "");
  if (mime && !/^(audio|video)\/[a-z0-9.+-]+(;.*)?$/i.test(mime)) return reply(200, { error: "bad_type" });
  const ip = h["x-nf-client-connection-ip"] || h["x-forwarded-for"] || "unknown";
  if (tooMany(ip)) return reply(200, { error: "slow_down" });
  const r = await sarvam.speechToEnglish(Buffer.from(b64, "base64"), mime);
  if (r.error) { console.log("calendar-voice failed: " + r.error + (r.status ? " " + r.status : "")); return reply(200, { error: r.error }); } // reason only, never the audio
  return reply(200, { text: r.text.slice(0, 600) });
};
exports._resetLimitForTest = () => hits.clear();
