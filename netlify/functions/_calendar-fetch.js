"use strict";
// Fetches a calendar link a parent pasted (the private "iCal address" Google,
// Apple and Outlook give out). The address is typed by a stranger on the open
// internet, so this file is the one place that decides whether the server is
// allowed to call it. Rules:
//   - https only (webcal:// is the same thing and is rewritten to https://)
//   - the connection itself refuses private, loopback and link-local addresses,
//     checked at connect time so a name that changes its answer cannot slip by
//   - at most 3 redirects, each one checked again
//   - 3 MB cap, 10 second cap, and the body must start like a calendar
const https = require("https");
const dns = require("dns");
const net = require("net");

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 3;

function isPrivateIPv4(a) {
  const p = a.split(".").map(Number);
  if (p.length !== 4 || p.some(n => !(n >= 0 && n <= 255))) return true;
  if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // carrier grade NAT
  if (p[0] === 169 && p[1] === 254) return true;               // link local, cloud metadata
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
  if (p[0] === 192 && p[1] === 168) return true;
  if (p[0] === 192 && p[1] === 0 && p[2] === 0) return true;
  if (p[0] >= 224) return true; // multicast and reserved
  return false;
}
function isPrivateIP(addr) {
  const a = String(addr || "").toLowerCase();
  if (net.isIPv4(a)) return isPrivateIPv4(a);
  if (net.isIPv6(a)) {
    if (a === "::" || a === "::1") return true;
    const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIPv4(mapped[1]);
    if (/^::ffff:/.test(a)) return true;
    if (/^f[cd]/.test(a)) return true;       // fc00::/7 unique local
    if (/^fe[89ab]/.test(a)) return true;    // fe80::/10 link local
    if (/^ff/.test(a)) return true;          // multicast
    return false;
  }
  return true; // not an address we understand: refuse
}

// Turns what the parent pasted into a clean https URL, or returns { error }.
function normaliseUrl(raw) {
  let s = String(raw == null ? "" : raw).trim();
  if (!s || s.length > 1000) return { error: "Paste the calendar link, the one that starts with https://" };
  s = s.replace(/^webcals?:\/\//i, "https://");
  let u;
  try { u = new URL(s); } catch (e) { return { error: "That does not look like a link" }; }
  if (u.protocol !== "https:") return { error: "The link must start with https:// or webcal://" };
  if (u.username || u.password) return { error: "That link has a login in it, which is not supported" };
  if (u.port && u.port !== "443") return { error: "That link uses an unusual port, which is not supported" };
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return { error: "That link does not point to a calendar service" };
  if ((net.isIP(host) || /^\[/.test(u.host)) && isPrivateIP(host.replace(/^\[|\]$/g, ""))) return { error: "That link does not point to a calendar service" };
  u.hash = "";
  return { url: u.toString() };
}

// Used as the `lookup` option of https.request, so the check happens on the
// address the socket will really use.
function guardedLookup(hostname, options, cb, resolver) {
  (resolver || dns.lookup)(hostname, { all: true, verbatim: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = Array.isArray(addrs) ? addrs : [{ address: addrs, family: net.isIPv6(addrs) ? 6 : 4 }];
    if (!list.length || list.some(a => isPrivateIP(a.address))) {
      const e = new Error("blocked address"); e.code = "EBLOCKED"; return cb(e);
    }
    if (options && options.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

function once(urlStr, redirectsLeft) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(urlStr); } catch (e) { return reject(new Error("bad url")); }
    const req = https.request({
      protocol: "https:", hostname: u.hostname, path: u.pathname + u.search, method: "GET", lookup: guardedLookup,
      headers: { "User-Agent": "Vaara-calendar-sync/1", Accept: "text/calendar, text/plain;q=0.8, */*;q=0.1" }, timeout: TIMEOUT_MS,
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error("too many redirects"));
        const next = normaliseUrl(new URL(res.headers.location, u).toString());
        if (next.error) return reject(new Error("redirect refused"));
        return once(next.url, redirectsLeft - 1).then(resolve, reject);
      }
      if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); return reject(Object.assign(new Error("status " + res.statusCode), { status: res.statusCode })); }
      const chunks = []; let n = 0;
      res.on("data", c => { n += c.length; if (n > MAX_BYTES) { req.destroy(new Error("too big")); } else chunks.push(c); });
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}

let testFetcher = null;
function _setFetcherForTest(fn) { testFetcher = fn; }

// Resolves to { text } or { error } with a message fit to show a parent.
async function fetchCalendar(rawUrl) {
  const n = normaliseUrl(rawUrl);
  if (n.error) return { error: n.error };
  let text;
  try {
    text = testFetcher ? await testFetcher(n.url) : await once(n.url, MAX_REDIRECTS);
  } catch (e) {
    if (e && e.code === "EBLOCKED") return { error: "That link does not point to a calendar service" };
    if (e && (e.status === 404 || e.status === 410)) return { error: "That calendar link no longer works. Copy the link again from your calendar app" };
    if (e && (e.status === 401 || e.status === 403)) return { error: "The calendar service refused the link. Use the private iCal address, not the page you see when signed in" };
    if (e && /too big/.test(e.message)) return { error: "That calendar is too large to read" };
    if (e && /timeout/.test(e.message)) return { error: "The calendar service took too long to answer. Try again in a minute" };
    return { error: "Could not reach that calendar link" };
  }
  if (!/^\s*BEGIN:VCALENDAR/i.test(text)) return { error: "That link is not a calendar feed. In Google Calendar use Settings, then \"Secret address in iCal format\"" };
  return { text, url: n.url };
}

module.exports = { fetchCalendar, normaliseUrl, isPrivateIP, guardedLookup, _setFetcherForTest, MAX_BYTES };
