// ═══════ HOUSEHOLD MEMORY — the compounding context layer ═══════
// Every other part of Vaara treats each week as a fresh start: same
// static profile (diet, cuisine, city), a new AI call, no memory of what
// actually happened last week or last month. This is the fix -- a
// lightweight, per-household record of real signals, fed back into
// generation so the app gets better at THIS family the longer it's used,
// not just "an eggetarian South Indian family" in the abstract.
//
// Deliberately NOT a heavy ML model. Just structured counts per dish:
// how many times it was kept vs swapped out of a generated plan, sent to
// the cook repeatedly (a real favorite signal), or marked "order it in"
// instead of cooked (a real avoidance signal). Small, explainable,
// auditable -- the opposite of a black box.
const { getStore } = require("@netlify/blobs");

const allowedOrigins = ["https://vaaram.netlify.app", "https://getvaara.com"];
const VALID_SIGNALS = ["kept", "swapped", "sent_to_cook", "ordered_in", "cooked"];

function normalizeEmail(email) {
  return (email || "").trim().toLowerCase();
}

exports.handler = async function (event, context) {
  const origin = event.headers.origin || event.headers.referer || "";
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o));
  if (!isAllowed) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }

  const store = getStore({
    name: "vaara-household-memory",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });

  if (event.httpMethod === "POST") {
    let body;
    try { body = JSON.parse(event.body); }
    catch (e) { return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) }; }

    const email = normalizeEmail(body.email);
    const dish = (body.dish || "").toString().trim();
    const signal = (body.signal || "").toString().trim();

    if (!email || !email.includes("@")) {
      return { statusCode: 400, body: JSON.stringify({ error: "Valid email required" }) };
    }
    if (!dish) {
      return { statusCode: 400, body: JSON.stringify({ error: "Dish name required" }) };
    }
    if (!VALID_SIGNALS.includes(signal)) {
      return { statusCode: 400, body: JSON.stringify({ error: `signal must be one of: ${VALID_SIGNALS.join(", ")}` }) };
    }

    try {
      const key = `memory-${email}`;
      const memory = (await store.get(key, { type: "json" })) || { dishes: {} };
      if (!memory.dishes[dish]) {
        memory.dishes[dish] = { kept: 0, swapped: 0, sent_to_cook: 0, ordered_in: 0, cooked: 0 };
      }
      memory.dishes[dish][signal] = (memory.dishes[dish][signal] || 0) + 1;
      memory.lastUpdated = new Date().toISOString();
      await store.setJSON(key, memory);
      return { statusCode: 200, body: JSON.stringify({ ok: true }) };
    } catch (e) {
      return { statusCode: 500, body: JSON.stringify({ error: "Storage failed" }) };
    }
  }

  if (event.httpMethod === "GET") {
    const params = event.queryStringParameters || {};
    const email = normalizeEmail(params.email);
    if (!email) {
      return { statusCode: 400, body: JSON.stringify({ error: "Email required" }) };
    }
    try {
      const memory = (await store.get(`memory-${email}`, { type: "json" })) || { dishes: {} };
      // Reduce to a short, prompt-ready summary rather than handing back
      // the full raw counts -- this is what actually gets injected into
      // the AI prompt, so keep it small and pre-sorted.
      const entries = Object.entries(memory.dishes);
      const favorites = entries
        .filter(([, c]) => (c.kept + c.sent_to_cook + c.cooked) >= 2 && c.swapped === 0)
        .sort((a, b) => (b[1].kept + b[1].sent_to_cook + b[1].cooked) - (a[1].kept + a[1].sent_to_cook + a[1].cooked))
        .slice(0, 8)
        .map(([dish]) => dish);
      const avoid = entries
        .filter(([, c]) => c.swapped >= 2 && c.kept === 0)
        .sort((a, b) => b[1].swapped - a[1].swapped)
        .slice(0, 8)
        .map(([dish]) => dish);
      const orderedInsteadOfCooked = entries
        .filter(([, c]) => c.ordered_in >= 2)
        .sort((a, b) => b[1].ordered_in - a[1].ordered_in)
        .slice(0, 5)
        .map(([dish]) => dish);
      return {
        statusCode: 200,
        body: JSON.stringify({ favorites, avoid, orderedInsteadOfCooked, hasHistory: entries.length > 0 })
      };
    } catch (e) {
      return { statusCode: 500, body: JSON.stringify({ error: "Storage failed" }) };
    }
  }

  return { statusCode: 405, body: "Method Not Allowed" };
};
