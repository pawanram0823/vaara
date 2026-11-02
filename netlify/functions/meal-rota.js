// Communal meal rota -- one shared schedule for a Children's House, on a single
// link the class passes around (same trust model as their WhatsApp group: the
// random id in the link is the only key). It replaces "open the school excel,
// then message the group to swap": everyone sees the same rota here, and a swap
// happens on the page.
//
// The schedule is public to anyone holding the link, by design -- the school
// already shares the same sheet with every parent. No accounts.
//
// Swap model (the one the class asked for): a parent marks their day "needs
// someone", which the whole class sees; whoever taps "I'll take it" becomes the
// cook for that day, and the rota updates for everyone.
//
// GET  /.netlify/functions/meal-rota?id=...                               -> rota
// POST { action: "create", school?, days: [{date, child, weekday?, meals?}] } -> { id }
// POST { action: "askSwap", id, date }                                   -> rota
// POST { action: "takeDay", id, date, taker }                            -> rota
// POST { action: "cancelSwap", id, date }                                -> rota
const { getStore } = require("@netlify/blobs");

const MAX_DAYS = 400;              // a rota rarely runs past a school year
const MAX_NAME = 60;
const MAX_SCHOOL = 80;
const ID_RE = /^[a-z0-9]{4,32}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function genId() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789"; // no ambiguous chars
  let s = "";
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}
function clean(s, max) { return String(s == null ? "" : s).trim().slice(0, max); }
function validDate(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d.getTime()) && s === d.toISOString().slice(0, 10);
}

function store() {
  return getStore({ name: "vaara-meal-rotas", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
}

// Build the stored day list from whatever the client parsed out of the sheet.
// Dates must be real and unique; the first entry for a date wins.
function cleanDays(raw) {
  const out = [];
  const seen = new Set();
  for (const d of Array.isArray(raw) ? raw : []) {
    const date = clean(d && d.date, 10);
    const child = clean(d && d.child, MAX_NAME);
    if (!validDate(date) || !child || seen.has(date)) continue;
    seen.add(date);
    const meals = Number(d && d.meals);
    out.push({
      date,
      child,
      original: child,                                   // who the sheet first assigned
      weekday: clean(d && d.weekday, 12),
      meals: Number.isFinite(meals) && meals > 0 && meals <= 200 ? Math.round(meals) : null,
      open: false,                                       // true while asking the group for a swap
      swapped: false,
    });
    if (out.length >= MAX_DAYS) break;
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

function reply(code, obj) {
  return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) };
}

exports.handler = async function (event) {
  try {
    const s = store();

    if (event.httpMethod === "GET") {
      const id = (event.queryStringParameters || {}).id || "";
      if (!ID_RE.test(id)) return reply(400, { error: "bad_id" });
      const rota = await s.get(id, { type: "json" });
      if (!rota) return reply(404, { error: "not_found" });
      return reply(200, rota);
    }

    if (event.httpMethod !== "POST") return reply(405, { error: "method" });

    let body;
    try { body = JSON.parse(event.body || "{}"); } catch (e) { return reply(400, { error: "bad_json" }); }

    if (body.action === "create") {
      const days = cleanDays(body.days);
      if (!days.length) return reply(400, { error: "no_days" });
      const rota = { school: clean(body.school, MAX_SCHOOL), days, createdAt: Date.now() };
      let id = genId(), made = false;
      for (let i = 0; i < 6 && !made; i++) {
        if ((await s.get(id)) === null) { await s.setJSON(id, rota); made = true; } else { id = genId(); }
      }
      if (!made) return reply(500, { error: "try_again" });
      return reply(200, { id });
    }

    // the three actions below all change one day of an existing rota
    const id = String(body.id || "");
    if (!ID_RE.test(id)) return reply(400, { error: "bad_id" });
    const date = clean(body.date, 10);
    if (!validDate(date)) return reply(400, { error: "bad_date" });
    const rota = await s.get(id, { type: "json" });
    if (!rota || !Array.isArray(rota.days)) return reply(404, { error: "not_found" });
    const day = rota.days.find((d) => d.date === date);
    if (!day) return reply(404, { error: "no_such_day" });

    if (body.action === "askSwap") {
      day.open = true;
      await s.setJSON(id, rota);
      return reply(200, rota);
    }
    if (body.action === "cancelSwap") {
      day.open = false;
      await s.setJSON(id, rota);
      return reply(200, rota);
    }
    if (body.action === "takeDay") {
      const taker = clean(body.taker, MAX_NAME);
      if (!taker) return reply(400, { error: "no_taker" });
      if (!day.open) return reply(409, { error: "not_open" }); // someone else got there first
      day.prev = day.child;      // who had it before this swap
      day.child = taker;
      day.open = false;
      day.swapped = true;
      await s.setJSON(id, rota);
      return reply(200, rota);
    }

    return reply(400, { error: "bad_action" });
  } catch (e) {
    return reply(500, { error: "server" });
  }
};

// test seams
exports._cleanDays = cleanDays;
exports._validDate = validDate;
