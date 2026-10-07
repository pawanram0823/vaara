// Recipe cost cut (7 Oct 2026): cheap model first, each dish generated once.
const test = require("node:test");
const assert = require("node:assert");
const recipe = require("../netlify/functions/recipe.js");

const good = { dish: "Paneer Butter Masala", serves: "4", time: "35", ingredients: ["250g paneer", "3 tomatoes"], steps: ["Blend.", "Simmer."] };
function fakeStore() { const m = new Map(); return { m, async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, JSON.stringify(v)); } }; }
function mockFetch(calls) {
  return async (url, opts) => { const b = JSON.parse(opts.body); calls.push(b.model);
    return { ok: true, json: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(good) }] }) }; };
}
const ev = (dishName, diet = "vegetarian") => ({ body: JSON.stringify({ dishName, diet }) });

test("the cheaper model is tried first", () => {
  assert.match(recipe._models.PRIMARY_MODEL, /haiku/);
  assert.match(recipe._models.FALLBACK_MODEL, /sonnet/);
});

test("same dish typed differently shares one cache key; diet is part of it", () => {
  assert.strictEqual(recipe.cacheKey("Paneer butter masala!", "vegetarian"), recipe.cacheKey("  paneer  BUTTER masala ", "vegetarian"));
  assert.notStrictEqual(recipe.cacheKey("Dal", "vegan"), recipe.cacheKey("Dal", "jain"));
  assert.strictEqual(recipe.cacheKey("   ", "vegan"), "");
});

test("second request for the same dish costs no AI call", async () => {
  process.env.ANTHROPIC_API_KEY = "test";
  const store = fakeStore(); recipe._setStoreForTest(store);
  const calls = []; const orig = global.fetch; global.fetch = mockFetch(calls);
  try {
    const a = await recipe.handler(ev("paneer butter masala"));
    const b = await recipe.handler(ev("Paneer Butter Masala!"));
    assert.strictEqual(JSON.parse(a.body).dish, "Paneer Butter Masala");
    assert.strictEqual(a.headers["X-Recipe-Cache"], "miss");
    assert.strictEqual(b.headers["X-Recipe-Cache"], "hit");
    assert.deepStrictEqual(calls, [recipe._models.PRIMARY_MODEL]); // one call total, cheap model
  } finally { global.fetch = orig; recipe._setStoreForTest(null); }
});

test("a broken cache never breaks the recipe", async () => {
  process.env.ANTHROPIC_API_KEY = "test";
  recipe._setStoreForTest({ async get() { throw new Error("down"); }, async setJSON() { throw new Error("down"); } });
  const calls = []; const orig = global.fetch; global.fetch = mockFetch(calls);
  try {
    const r = await recipe.handler(ev("Sambar"));
    assert.strictEqual(r.statusCode, 200);
    assert.ok(JSON.parse(r.body).steps.length);
  } finally { global.fetch = orig; recipe._setStoreForTest(null); }
});
