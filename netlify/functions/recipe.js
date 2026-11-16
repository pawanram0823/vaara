// ═══════ RECIPE LOOKUP ═══════
// Lets someone type ANY dish name and get a real recipe back -- ingredients
// and steps -- unlike the existing "what's this?" tooltip, which only shows
// a one-line description for dishes already in the app's own dictionary and
// only for dishes already sitting in a plan. This works for anything,
// typed fresh, diet-aware.
// 7 Oct 2026 (cost): the cheaper, faster model goes first now; the larger
// model is only the fallback when the cheap one fails or times out. And every
// good recipe is cached, so each dish is generated once, not once per person.
const PRIMARY_MODEL = "claude-haiku-4-5-20251001";
const FALLBACK_MODEL = "claude-sonnet-5";
const CACHE_VERSION = "r1";
const { getStore } = require("@netlify/blobs");

// Same dish, typed differently ("Paneer butter masala!", " paneer  BUTTER masala"),
// is the same cache entry. Diet stays in the key because substitutions can differ.
function cacheKey(dishName, diet) {
  const dish = String(dishName || "").toLowerCase().normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, "-");
  const d = String(diet || "eggetarian").toLowerCase().replace(/[^a-z-]/g, "");
  return dish ? `${CACHE_VERSION}:${d}:${dish}` : "";
}

let storeOverride = null; // tests inject a fake store
function getRecipeStore() {
  if (storeOverride) return storeOverride;
  try {
    return getStore({ name: "vaara-recipe-cache", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
  } catch (e) {
    return null; // no cache: still answer live
  }
}

function buildPrompt(dishName, safeDiet) {
  return `Give a real, practical home-cook recipe for: "${dishName}".
Diet context: ${safeDiet} (only mention this if it's genuinely relevant to substitutions).
Keep it realistic for an Indian home kitchen -- proper ingredient quantities, clear steps.
BE COMPACT: at most 12 ingredients (quantity + name only, no commentary) and at most 8 steps, each step one or two short sentences. No tips, no variations, no intro.
If the input names more than one dish (e.g. "X and Y"), just pick the first/primary one rather than trying to cover both -- never refuse or ask which one they meant.
If the dish name is ambiguous or ridiculous/not a real dish, say so honestly rather than inventing something.
If the input is a bare generic category word rather than a specific dish (e.g. "Poriyal", "Sambar", "Dal", "Sabzi", "Palya", "Vepudu", "Thoran", "Kootu" with no vegetable or main ingredient named) -- these are TYPES of dish, not dishes themselves -- pick one common, real, specific variety of that category (e.g. "Poriyal" -> "Beans Poriyal") and give the recipe for that, rather than inventing a generic recipe or asking which vegetable they meant. Always return the specific name you picked, never the bare category word, in "dish" below.
Respond with ONLY a JSON object, no other text before or after it, no markdown code fences:
{"dish": "corrected/clean, specific dish name", "serves": "number", "time": "total time in minutes", "ingredients": ["item 1", "item 2"], "steps": ["step one", "step two"]}
If this isn't a real, makeable dish, instead respond with:
{"error": "one sentence explaining why"}`;
}

// Turns one Anthropic API response into either a clean recipe or a specific,
// diagnosable error. Pure function so tests can feed it real-shaped
// responses (including truncated ones) without a network call.
//
// 2026-10-07 audit: Sambar and Paneer Butter Masala failed with the generic
// "Couldn't fetch that recipe". Long recipes are the ones that run past the
// old 800-token cap, which cuts the JSON off mid-way, so parsing failed. The
// cap was never reported separately from other parse failures, so there was
// no way to tell. stop_reason "max_tokens" now gets its own error ("truncated")
// and triggers a retry on a faster model.
function extractRecipe(data, dishName) {
  const text = (data && data.content || []).find(b => b.type === "text")?.text || "";
  const stopReason = data && data.stop_reason;
  if (stopReason === "max_tokens") {
    return { error: "truncated", raw: text.slice(0, 400), dishNameGiven: dishName };
  }
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/```json|```/g, "").trim());
  } catch (e) {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) { try { parsed = JSON.parse(jsonMatch[0]); } catch (e2) {} }
  }
  if (!parsed) return { error: "parse_failed", raw: text.slice(0, 400), dishNameGiven: dishName };
  if (parsed.error) return { error: "not_a_real_dish", detail: parsed.error };
  if (!parsed.dish || !String(parsed.dish).trim()) {
    return { error: "parse_failed", raw: text.slice(0, 400), dishNameGiven: dishName };
  }
  const ingredients = Array.isArray(parsed.ingredients) ? parsed.ingredients.map(s => String(s).trim()).filter(Boolean) : [];
  const steps = Array.isArray(parsed.steps) ? parsed.steps.map(s => String(s).trim()).filter(Boolean) : [];
  // A "recipe" with no ingredients or no steps is not a recipe. Treat it as a
  // failure so the retry path runs, rather than showing an empty card.
  if (!ingredients.length || !steps.length) {
    return { error: "parse_failed", raw: text.slice(0, 400), dishNameGiven: dishName };
  }
  return {
    recipe: {
      dish: String(parsed.dish).trim(),
      serves: parsed.serves ? String(parsed.serves).trim() : "",
      time: parsed.time ? String(parsed.time).trim() : "",
      ingredients,
      steps,
    },
  };
}

async function callModel(apiKey, model, prompt, maxTokens, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }),
    });
    if (!response.ok) {
      return { error: "api_call_failed", detail: (await response.text()).slice(0, 500), status: 502 };
    }
    return { data: await response.json() };
  } catch (err) {
    if (err.name === "AbortError") return { error: "timeout" };
    return { error: "server_exception", detail: err.message, status: 500 };
  } finally {
    clearTimeout(timeoutId);
  }
}

exports.buildPrompt = buildPrompt;
exports.extractRecipe = extractRecipe;
exports.cacheKey = cacheKey;
exports._setStoreForTest = (s) => { storeOverride = s; };
exports._models = { PRIMARY_MODEL, FALLBACK_MODEL };

exports.handler = async (event) => {
  // Only the Vaara site itself may call this (it spends the Anthropic/Sarvam balance). Headers can be spoofed, so the
  // per-IP limit below is the second lock: a loop from one address stops after a handful of calls.
  {
    const origin = (event.headers && (event.headers.origin || event.headers.referer)) || "";
    if (!require("./_allowed-origins").some(o => origin.startsWith(o))) return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }
  if (await require("./_rate-limit").overLimit(event, "recipe", 40, 10 * 60 * 1000)) return require("./_rate-limit").TOO_MANY;
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

  if (!ANTHROPIC_API_KEY) {
    return { statusCode: 500, body: JSON.stringify({ error: "API key not configured on server" }) };
  }

  let body = {};
  try { body = JSON.parse(event.body || "{}"); } catch (e) {}
  const { dishName, diet } = body;
  if (!dishName || !dishName.trim()) {
    return { statusCode: 400, body: JSON.stringify({ error: "No dish name provided" }) };
  }
  const prompt = buildPrompt(dishName, diet || "eggetarian");

  // Cache first: a dish someone already looked up costs nothing the second time.
  const key = cacheKey(dishName, diet);
  const store = key ? getRecipeStore() : null;
  if (store) {
    try {
      const cached = await store.get(key, { type: "json" });
      if (cached && cached.dish && Array.isArray(cached.steps) && cached.steps.length) {
        return { statusCode: 200, headers: { "Content-Type": "application/json", "X-Recipe-Cache": "hit" }, body: JSON.stringify(cached) };
      }
    } catch (e) { console.error("recipe cache read failed", e.message); }
  }

  // Attempt 1: the main model, 1500 tokens (was 800, which long recipes
  // overran), 13s. Attempt 2, only if attempt 1 timed out, was cut off, or
  // returned something unusable: the faster model, 8s. Worst case is about
  // 21s, in line with the page's own 25s wait. A real "that is not a dish"
  // answer from the model is final and is never retried.
  const attempts = [
    { model: PRIMARY_MODEL, maxTokens: 1500, timeoutMs: 10000 },
    { model: FALLBACK_MODEL, maxTokens: 1500, timeoutMs: 11000 },
  ];
  let last = null;
  for (const a of attempts) {
    const res = await callModel(ANTHROPIC_API_KEY, a.model, prompt, a.maxTokens, a.timeoutMs);
    if (res.error) {
      console.error("recipe attempt failed", a.model, res.error, res.detail || "");
      last = res;
      continue;
    }
    const out = extractRecipe(res.data, dishName);
    if (out.recipe) {
      if (store) {
        // Save under what was typed and under the clean name the model returned,
        // so "paneer butter masala" and "Paneer Butter Masala" both hit next time.
        const keys = new Set([key, cacheKey(out.recipe.dish, diet)].filter(Boolean));
        for (const k of keys) {
          try { await store.setJSON(k, out.recipe); } catch (e) { console.error("recipe cache write failed", e.message); }
        }
      }
      return { statusCode: 200, headers: { "Content-Type": "application/json", "X-Recipe-Cache": "miss" }, body: JSON.stringify(out.recipe) };
    }
    if (out.error === "not_a_real_dish") {
      return { statusCode: 200, body: JSON.stringify(out) };
    }
    console.error("recipe attempt unusable", a.model, out.error, (out.raw || "").slice(0, 120));
    last = out;
  }
  const status = last && last.status ? last.status : 200;
  return { statusCode: status, body: JSON.stringify(last || { error: "parse_failed" }) };
};
