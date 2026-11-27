"use strict";
// Fetches a Google Sheet a parent pasted a link to, as an .xlsx file (every tab).
// The address is typed by a stranger, so this file decides what the server may call:
//   - only docs.google.com/spreadsheets/d/<id> links are accepted
//   - the address that is fetched is built here from the id, never taken from the link
//   - redirects may only go to google.com or googleusercontent.com hosts
//   - the connection itself refuses private and loopback addresses (guardedLookup)
//   - at most 3 redirects, 3 MB, 10 seconds, and the body must be a real .xlsx (a zip)
// A sheet that is not shared with "Anyone with the link" answers with a sign-in
// page instead of a file. That is reported as "private", never passed on.
const https = require("https");
const { guardedLookup } = require("./_calendar-fetch");

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 3;

// Returns { id } or { error: "bad_link" }.
function parseSheetUrl(raw) {
  let s = String(raw == null ? "" : raw).trim();
  if (!s || s.length > 600) return { error: "bad_link" };
  if (/^docs\.google\.com\//i.test(s)) s = "https://" + s;
  let u;
  try { u = new URL(s); } catch (e) { return { error: "bad_link" }; }
  if (u.protocol !== "https:" || u.hostname.toLowerCase() !== "docs.google.com" || u.username || u.password || (u.port && u.port !== "443")) return { error: "bad_link" };
  const m = u.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})(\/|$)/);
  if (!m) return { error: "bad_link" };
  return { id: m[1] };
}
function exportUrl(id) { return "https://docs.google.com/spreadsheets/d/" + id + "/export?format=xlsx"; }

function hostAllowed(host, first) {
  const h = String(host || "").toLowerCase();
  if (first) return h === "docs.google.com";
  return h === "docs.google.com" || h.endsWith(".google.com") || h.endsWith(".googleusercontent.com");
}

function once(urlStr, redirectsLeft, first) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(urlStr); } catch (e) { return reject(Object.assign(new Error("bad url"), { code: "bad_link" })); }
    if (u.protocol !== "https:" || !hostAllowed(u.hostname, first)) return reject(Object.assign(new Error("host refused"), { code: "private" }));
    const req = https.request({
      protocol: "https:", hostname: u.hostname, path: u.pathname + u.search, method: "GET", lookup: guardedLookup,
      headers: { "User-Agent": "Vaara-sheet-read/1", Accept: "*/*" }, timeout: TIMEOUT_MS,
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(Object.assign(new Error("too many redirects"), { code: "unreachable" }));
        let next; try { next = new URL(res.headers.location, u).toString(); } catch (e) { return reject(Object.assign(new Error("bad redirect"), { code: "unreachable" })); }
        return once(next, redirectsLeft - 1, false).then(resolve, reject);
      }
      if (res.statusCode === 401 || res.statusCode === 403 || res.statusCode === 404) { res.resume(); return reject(Object.assign(new Error("status " + res.statusCode), { code: "private" })); }
      if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); return reject(Object.assign(new Error("status " + res.statusCode), { code: "unreachable" })); }
      const chunks = []; let n = 0;
      res.on("data", c => { n += c.length; if (n > MAX_BYTES) req.destroy(Object.assign(new Error("too big"), { code: "too_big" })); else chunks.push(c); });
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "timeout" })));
    req.on("error", reject);
    req.end();
  });
}

let testFetcher = null;
function _setFetcherForTest(fn) { testFetcher = fn; }

// Resolves to { data: Buffer } or { error: code }.
async function fetchSheet(rawUrl) {
  const p = parseSheetUrl(rawUrl);
  if (p.error) return { error: p.error };
  let buf;
  try {
    buf = testFetcher ? await testFetcher(exportUrl(p.id)) : await once(exportUrl(p.id), MAX_REDIRECTS, true);
  } catch (e) {
    if (e && e.code === "EBLOCKED") return { error: "private" };
    return { error: (e && ["private", "too_big", "timeout", "bad_link", "unreachable"].includes(e.code)) ? e.code : "unreachable" };
  }
  // A real .xlsx is a zip file: it starts with the letters PK. A sign-in page is HTML.
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) return { error: "private" };
  return { data: buf };
}


// One tab as CSV text, by its gid. Same guards as the .xlsx read. A sheet that is not shared with
// "Anyone with the link" answers with a sign-in page (HTML), which is reported as "private".
function csvUrl(id, gid) { return "https://docs.google.com/spreadsheets/d/" + id + "/export?format=csv&gid=" + encodeURIComponent(gid); }
async function fetchCsvTab(id, gid) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(String(id)) || !/^\d{1,12}$/.test(String(gid))) return { error: "bad_link" };
  let buf;
  try {
    buf = testFetcher ? await testFetcher(csvUrl(id, gid)) : await once(csvUrl(id, gid), MAX_REDIRECTS, true);
  } catch (e) {
    return { error: (e && ["private", "too_big", "timeout", "unreachable"].includes(e.code)) ? e.code : "unreachable" };
  }
  const text = Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf || "");
  if (!text.trim() || /^\s*</.test(text)) return { error: "private" };
  return { text };
}

module.exports = { fetchCsvTab, csvUrl, fetchSheet, parseSheetUrl, exportUrl, hostAllowed, _setFetcherForTest, MAX_BYTES };
