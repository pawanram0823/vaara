// Regression tests for netlify/functions/recipe.js (2026-10-07 audit:
// Sambar and Paneer Butter Masala failed with a generic error).
// No network: feeds extractRecipe real-shaped API responses.
const test = require("node:test");
const assert = require("node:assert");
const { extractRecipe, buildPrompt } = require("../netlify/functions/recipe.js");

const good = {
  dish: "Paneer Butter Masala", serves: "4", time: "35",
  ingredients: ["250g paneer", "3 tomatoes", "2 tbsp butter"],
  steps: ["Blend tomatoes.", "Simmer with butter.", "Add paneer."],
};
const resp = (text, stop = "end_turn") => ({ stop_reason: stop, content: [{ type: "text", text }] });

test("clean JSON becomes a recipe", () => {
  const out = extractRecipe(resp(JSON.stringify(good)), "Paneer butter masala");
  assert.ok(out.recipe);
  assert.strictEqual(out.recipe.dish, "Paneer Butter Masala");
  assert.strictEqual(out.recipe.steps.length, 3);
});

test("JSON inside code fences or with chatter still parses", () => {
  assert.ok(extractRecipe(resp("```json\n" + JSON.stringify(good) + "\n```"), "x").recipe);
  assert.ok(extractRecipe(resp("Here you go: " + JSON.stringify(good) + " Enjoy!"), "x").recipe);
});

test("output cut off at the token cap is reported as 'truncated', not a vague parse failure", () => {
  const cut = JSON.stringify(good).slice(0, 80);
  const out = extractRecipe(resp(cut, "max_tokens"), "Sambar");
  assert.strictEqual(out.error, "truncated");
  assert.ok(!out.recipe);
});

test("truncated JSON that slipped through without the stop reason is still a failure (so the retry runs)", () => {
  const out = extractRecipe(resp(JSON.stringify(good).slice(0, 90)), "Sambar");
  assert.ok(out.error);
  assert.ok(!out.recipe);
});

test("a recipe with no steps or no ingredients is not accepted", () => {
  assert.ok(extractRecipe(resp(JSON.stringify({ ...good, steps: [] })), "x").error);
  assert.ok(extractRecipe(resp(JSON.stringify({ ...good, ingredients: [] })), "x").error);
});

test("model saying 'not a dish' is final, with its reason", () => {
  const out = extractRecipe(resp('{"error":"Not a real dish."}'), "asdf");
  assert.strictEqual(out.error, "not_a_real_dish");
  assert.strictEqual(out.detail, "Not a real dish.");
});

test("non-text first block does not break parsing", () => {
  const data = { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "..." }, { type: "text", text: JSON.stringify(good) }] };
  assert.ok(extractRecipe(data, "x").recipe);
});

test("prompt asks for a compact recipe and keeps the generic-word rule", () => {
  const p = buildPrompt("Sambar", "vegetarian");
  assert.match(p, /at most 12 ingredients/);
  assert.match(p, /at most 8 steps/);
  assert.match(p, /Sambar/);
});

// Handler-level: first attempt cut off -> second (fast) attempt succeeds.
test("handler retries on the fast model when the first answer is cut off", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  const { handler } = require("../netlify/functions/recipe.js");
  const models = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    models.push(body.model);
    const first = models.length === 1;
    const payload = first
      ? { stop_reason: "max_tokens", content: [{ type: "text", text: '{"dish":"Sambar","serves":"4","ti' }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ ...good, dish: "Sambar" }) }] };
    return { ok: true, json: async () => payload, text: async () => "" };
  };
  try {
    const res = await handler({ body: JSON.stringify({ dishName: "Sambar", diet: "vegetarian" }) });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(JSON.parse(res.body).dish, "Sambar");
    assert.strictEqual(models.length, 2);
    assert.notStrictEqual(models[0], models[1]);
  } finally {
    global.fetch = realFetch;
  }
});

test("handler does not retry when the model says it is not a dish", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  const { handler } = require("../netlify/functions/recipe.js");
  let calls = 0;
  const realFetch = global.fetch;
  global.fetch = async () => {
    calls++;
    return { ok: true, json: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: '{"error":"Not a dish."}' }] }), text: async () => "" };
  };
  try {
    const res = await handler({ body: JSON.stringify({ dishName: "zzzz" }) });
    assert.strictEqual(JSON.parse(res.body).error, "not_a_real_dish");
    assert.strictEqual(calls, 1);
  } finally {
    global.fetch = realFetch;
  }
});
