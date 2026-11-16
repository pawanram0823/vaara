// Residents' association dues lookup. The house list lives only here on the server
// (private/dues.json, bundled into this function and never served to browsers).
// The browser sends a house number and the last 4 digits of the registered mobile,
// and gets back ONLY that one house's name and amount, or a fixed message.
const { getStore, connectLambda } = require("@netlify/blobs");
const DATA = require("../../private/dues.json");

const MAX_TRIES = 5, WINDOW_MS = 10 * 60 * 1000;
const HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

function norm(h) { return String(h || "").toUpperCase().replace(/\s+/g, "").replace(/^(NO\.?|#)/, ""); }

// One answer for "not on the list", "already paid", "wrong digits" and "no mobile on file".
// Telling them apart would let anyone type house numbers with random digits and learn
// which neighbours still owe money.
function notFound() {
  return { status: "none", message: "We could not find pending dues for these details. If you think this is wrong, please call " + DATA.committeePhone + "." };
}

function lookup(house, last4) {
  const h = DATA.houses.find(x => norm(x.house) === norm(house));
  if (!h || h.paid || !h.last4 || !h.last4.length || !h.last4.includes(last4)) return notFound();
  return { status: "due", owner: h.owner, house: h.house, due: h.due };
}

function rateStore() { return getStore("dues-lookup-limits"); }
async function allowed(ip, now) {
  const s = rateStore();
  const key = "ip-" + String(ip).replace(/[^a-zA-Z0-9.:_-]/g, "_");
  const prev = ((await s.get(key, { type: "json" }).catch(() => null)) || []).filter(t => now - t < WINDOW_MS);
  if (prev.length >= MAX_TRIES) return false;
  prev.push(now);
  await s.setJSON(key, prev);
  return true;
}

exports.lookup = lookup;
exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, headers: HEADERS, body: JSON.stringify({ status: "error" }) };
  let b = {};
  try { b = JSON.parse(event.body || "{}"); } catch (e) {}
  const house = String(b.house || "").slice(0, 12), last4 = String(b.last4 || "").replace(/\D/g, "");
  if (!norm(house) || last4.length !== 4) return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ status: "error", message: "Please enter the house number and the last 4 digits of your mobile." }) };
  try { if (connectLambda && event.blobs) connectLambda(event); } catch (e) {}
  const h = event.headers || {};
  const ip = h["x-nf-client-connection-ip"] || h["x-forwarded-for"] || "unknown";
  let ok = true;
  try { ok = await allowed(ip, Date.now()); } catch (e) { ok = true; } // storage hiccup: don't lock out a pensioner
  if (!ok) return { statusCode: 429, headers: HEADERS, body: JSON.stringify({ status: "wait", message: "Too many tries. Please wait 10 minutes and try again, or call " + DATA.committeePhone + "." }) };
  return { statusCode: 200, headers: HEADERS, body: JSON.stringify(lookup(house, last4)) };
};
