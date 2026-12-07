"use strict";
// The 2027 calendar's payment check. Before this, the page gave the files to anyone who tapped
// "I have paid", or who added ?paid=99 to the link. Now the files unlock only for a payment that
// Razorpay itself reported.
//
// How it works:
//   1. razorpay-webhook.js (signed by Razorpay, checked there) hands every captured INR payment of
//      ₹49 or ₹99 to record() below. We keep the payment id, the amount, the time and SHA-256 hashes
//      of the email and phone typed on Razorpay's page. No email or phone is stored as text.
//   2. Back on the calendar page, the person types the email or phone they paid with. claim finds
//      an unclaimed-enough payment with that email or phone, at least the tier's amount, from the last
//      30 days, and returns a signed token for this phone (device id made by the page).
//   3. Before every paid download the page sends the token to verify. The PDF is still made in the
//      browser, so someone who rewrites the page's code can get around this; tapping a button or
//      changing the link no longer can.
//
// One payment unlocks up to 3 phones (their own, a partner's, a second try), then it is used up.
// The token key is derived from RAZORPAY_WEBHOOK_SECRET, so no new setting is needed.
const crypto = require("crypto");
const { getStore } = require("@netlify/blobs");
const allowedOrigins = require("./_allowed-origins");
const { overLimit, TOO_MANY } = require("./_rate-limit.js");

const TIERS = { "49": 4900, "99": 9900 };
const MAX_DEVICES = 3;
const CLAIM_DAYS = 30;

function store() { return getStore({ name: "vaara-cal27-pay", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN }); }
function reply(code, obj) { return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) }; }
const sha = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");

// The same person can type their email in any case, and a phone with or without +91 or a leading 0.
function normEmail(s) { const e = String(s || "").trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ""; }
function normPhone(s) {
  const d = String(s || "").replace(/\D/g, "");
  if (/^[6-9]\d{9}$/.test(d)) return d;
  if (/^0[6-9]\d{9}$/.test(d)) return d.slice(1);
  if (/^91[6-9]\d{9}$/.test(d)) return d.slice(2);
  return d.length >= 8 && d.length <= 15 ? d : "";
}
// What the person typed -> the hash we look up. Email if it looks like one, otherwise a phone.
function whoKey(s) {
  const e = normEmail(s); if (e) return "e-" + sha("email:" + e);
  const p = normPhone(s); if (p) return "e-" + sha("phone:" + p);
  return "";
}

function tokenKey() {
  const s = process.env.RAZORPAY_WEBHOOK_SECRET;
  return s ? crypto.createHmac("sha256", s).update("vaara-cal27-token-v1").digest() : null;
}
function sign(body) { const k = tokenKey(); return k ? crypto.createHmac("sha256", k).update(body).digest("hex") : ""; }
function makeToken(pid, tier, dev) {
  const body = pid + "|" + tier + "|" + dev;
  return Buffer.from(body).toString("base64url") + "." + sign(body);
}
function readToken(tok, dev) {
  const parts = String(tok || "").split(".");
  if (parts.length !== 2 || !tokenKey()) return null;
  let body = ""; try { body = Buffer.from(parts[0], "base64url").toString("utf8"); } catch (e) { return null; }
  const want = Buffer.from(sign(body)), got = Buffer.from(parts[1]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  const [pid, tier, d] = body.split("|");
  if (!pid || !TIERS[tier] || d !== dev) return null;
  return { pid, tier };
}
const okDevice = (d) => /^[a-z0-9]{12,40}$/.test(String(d || ""));

// The owner (Pawan) downloads his own calendars without paying. Proof is the private stats key
// (env CAL_STATS_KEY), which his phone keeps after he opens his private stats link once. Buyers never
// see that key, so this is not a free unlock for them. The key is checked again on every download,
// so changing CAL_STATS_KEY in Netlify switches every owner phone off at once.
function ownerKeyOk(k) {
  const want = process.env.CAL_STATS_KEY || "";
  if (want.length < 16) return false;
  const a = crypto.createHash("sha256").update(String(k || "")).digest();
  const b = crypto.createHash("sha256").update(want).digest();
  return crypto.timingSafeEqual(a, b);
}
function owner(key, dev) {
  if (!okDevice(dev)) return { error: "bad_device" };
  if (!ownerKeyOk(key)) return { error: "not_owner" };
  return { ok: true, tier: "99", owner: true, token: makeToken("owner", "99", dev) };
}

// Called by razorpay-webhook.js after it has checked Razorpay's signature. Returns true when kept.
async function record(p, s) {
  s = s || store();
  if (!p || !p.id || p.currency !== "INR" || (p.amount !== 4900 && p.amount !== 9900)) return false;
  const pkey = "p-" + String(p.id).replace(/[^A-Za-z0-9_]/g, "");
  const existing = await s.get(pkey, { type: "json" });
  if (!existing) await s.setJSON(pkey, { id: p.id, amount: p.amount, at: Date.now(), devices: [] });
  const keys = [whoKey(p.email), whoKey(p.contact)].filter(Boolean);
  for (const k of keys) {
    const list = (await s.get(k, { type: "json" })) || [];
    if (list.indexOf(pkey) < 0) { list.push(pkey); await s.setJSON(k, list.slice(-20)); }
  }
  return true;
}

async function claim(who, tier, dev, s) {
  s = s || store();
  const k = whoKey(who);
  if (!k) return { error: "bad_who" };
  if (!TIERS[tier]) return { error: "bad_tier" };
  if (!okDevice(dev)) return { error: "bad_device" };
  const list = (await s.get(k, { type: "json" })) || [];
  const since = Date.now() - CLAIM_DAYS * 86400000;
  let fallback = null;
  for (const pkey of list.slice().reverse()) {
    const rec = await s.get(pkey, { type: "json" });
    if (!rec || rec.at < since || rec.amount < TIERS[tier]) continue;
    const devs = Array.isArray(rec.devices) ? rec.devices : [];
    const got = rec.amount >= 9900 ? "99" : "49";
    if (devs.indexOf(dev) >= 0) return { ok: true, tier: got, token: makeToken(rec.id, got, dev) };
    if (devs.length >= MAX_DEVICES) { fallback = fallback || { error: "used_up" }; continue; }
    devs.push(dev); rec.devices = devs;
    await s.setJSON(pkey, rec);
    return { ok: true, tier: got, token: makeToken(rec.id, got, dev) };
  }
  return fallback || { error: "not_found" };
}

async function verify(tok, dev, s, key) {
  s = s || store();
  const t = readToken(tok, dev);
  if (!t) return { error: "bad_token" };
  if (t.pid === "owner") return ownerKeyOk(key) ? { ok: true, tier: "99" } : { error: "bad_token" };
  const rec = await s.get("p-" + t.pid.replace(/[^A-Za-z0-9_]/g, ""), { type: "json" });
  if (!rec || !Array.isArray(rec.devices) || rec.devices.indexOf(dev) < 0) return { error: "bad_token" };
  return { ok: true, tier: t.tier };
}

exports.handler = async (event) => {
  const h = event.headers || {};
  const origin = h.origin || h.Origin || "";
  if (origin && !/^http:\/\/localhost(:\d+)?$/.test(origin) && !allowedOrigins.includes(origin)) return reply(403, { error: "origin_not_allowed" });
  if (event.httpMethod !== "POST") return reply(405, { error: "post_only" });
  if (!tokenKey()) return reply(500, { error: "not_configured" });
  let b = {}; try { b = JSON.parse(event.body || "{}"); } catch (e) { return reply(400, { error: "bad_json" }); }
  try {
    if (b.action === "claim") {
      if (await overLimit(event, "cal27claim", 20, 600000)) return TOO_MANY;
      return reply(200, await claim(b.who, String(b.tier || ""), String(b.device || "")));
    }
    if (b.action === "verify") {
      if (await overLimit(event, "cal27verify", 60, 600000)) return TOO_MANY;
      return reply(200, await verify(b.token, String(b.device || ""), undefined, b.key));
    }
    if (b.action === "owner") {
      if (await overLimit(event, "cal27owner", 10, 600000)) return TOO_MANY;
      return reply(200, owner(b.key, String(b.device || "")));
    }
    return reply(400, { error: "bad_action" });
  } catch (e) {
    console.log("cal27-pay failed: " + (e && e.message));
    return reply(200, { error: "busy" });
  }
};
exports.record = record;
exports._test = { claim, verify, record, whoKey, makeToken, readToken, owner, ownerKeyOk };
