// Which fresh vegetables does each dish need cut? Used by the "Veggies to cut" card in
// Send to Cook. The model only SUGGESTS: the person sees the list, removes anything wrong,
// and approves it before it is ever sent to a cook or put in a notification.
// Output is validated here, never trusted as-is. Nothing is stored by this function.
const allowedOrigins = require("./_allowed-origins");

const MAX_DISHES = 24;
const MAX_VEG_PER_DISH = 8;

// Pure, so it can be tested without the network. Turns whatever the model returned into
// { "<dish>": ["Onion", "Tomato"] } for exactly the dishes that were asked about.
function cleanVeg(parsed, dishes) {
  const out = {};
  const src = parsed && typeof parsed === "object" && parsed.veg && typeof parsed.veg === "object" ? parsed.veg : {};
  for (const dish of dishes) {
    const raw = Array.isArray(src[dish]) ? src[dish] : [];
    const seen = new Set(), list = [];
    for (const v of raw) {
      if (typeof v !== "string") continue;
      const t = v.replace(/[^\p{L}\p{N} \-()]/gu, "").trim().slice(0, 30);
      if (!t) continue;
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k); list.push(t.charAt(0).toUpperCase() + t.slice(1));
      if (list.length >= MAX_VEG_PER_DISH) break;
    }
    out[dish] = list;
  }
  return out;
}

function cleanDishes(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set(), out = [];
  for (const d of input) {
    if (typeof d !== "string") continue;
    const t = d.trim().slice(0, 120);
    if (!t || seen.has(t)) continue;
    seen.add(t); out.push(t);
    if (out.length >= MAX_DISHES) break;
  }
  return out;
}

exports.handler = async (event) => {
  const origin = event.headers.origin || event.headers.referer || "";
  if (!allowedOrigins.some((o) => origin.startsWith(o))) return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  if (event.httpMethod !== "POST") return { statusCode: 405, body: JSON.stringify({ error: "Method not allowed" }) };
  const KEY = process.env.ANTHROPIC_API_KEY;
  if (!KEY) return { statusCode: 500, body: JSON.stringify({ error: "ANTHROPIC_API_KEY not configured" }) };

  let body;
  try { body = JSON.parse(event.body || "{}"); } catch (e) { return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) }; }
  const dishes = cleanDishes(body.dishes);
  if (!dishes.length) return { statusCode: 400, body: JSON.stringify({ error: "No dishes" }) };

  const prompt = `An Indian home cook needs to know which fresh produce to cut for each dish below. For every dish, list the fresh vegetables, greens and fruits that must be washed and cut or chopped to make it (for example onion, tomato, beans, carrot, spinach, banana). Leave out pulses, rice, flour, spices, oil, ghee, dairy, eggs, meat and anything that is not cut. Use plain common English names, 1 to 3 words each, at most ${MAX_VEG_PER_DISH} per dish. If you are not reasonably sure what a dish needs, return an empty list for it rather than guessing.

Dishes (use these exact strings as keys):
${dishes.map((d) => "- " + d).join("\n")}

Respond with ONLY a JSON object, no other text, no markdown fences:
{"veg": {"<dish>": ["Onion", "Tomato"]}}`;

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: "claude-sonnet-5", max_tokens: 1500, messages: [{ role: "user", content: prompt }] }),
    });
    if (!res.ok) return { statusCode: 502, body: JSON.stringify({ error: "api_call_failed" }) };
    const data = await res.json();
    const block = (data.content || []).find((b) => b.type === "text");
    const text = block ? block.text : "";
    let parsed = null;
    try { parsed = JSON.parse(text.trim()); } catch (e) {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) { try { parsed = JSON.parse(m[0]); } catch (e2) { parsed = null; } }
    }
    if (!parsed) return { statusCode: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify({ veg: cleanVeg(null, dishes), error: "could_not_parse" }) };
    return { statusCode: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify({ veg: cleanVeg(parsed, dishes) }) };
  } catch (e) {
    return { statusCode: 502, body: JSON.stringify({ error: "network" }) };
  }
};

exports.cleanVeg = cleanVeg;
exports.cleanDishes = cleanDishes;
