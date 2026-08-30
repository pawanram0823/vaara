const { test } = require("node:test");
const assert = require("node:assert");
const { loadDietFunctions } = require("./extract-diet-functions.js");

const { dietFilter, dietMismatchInText } = loadDietFunctions();

// ── dietFilter: meat ──
test("vegetarian: plain English meat name is filtered out", () => {
  const result = dietFilter([{ name: "Chicken Curry" }], "vegetarian");
  assert.strictEqual(result.length, 0);
});

test("vegetarian: vernacular meat word with no English meat word is filtered out (regression: Meen Mulakittathu / Macher Jhol bug)", () => {
  const dishes = [{ name: "Meen Mulakittathu" }, { name: "Macher Jhol" }, { name: "Kosha Mangsho" }];
  const result = dietFilter(dishes, "vegetarian");
  assert.strictEqual(result.length, 0, "all three vernacular meat dishes should be filtered");
});

test("vegetarian: dish tagged with a meat protein field, even if the name itself doesn't say so, is filtered out", () => {
  const result = dietFilter([{ name: "Special Combo", protein: "fish" }], "vegetarian");
  assert.strictEqual(result.length, 0);
});

// ── dietFilter: egg ──
test("vegetarian: egg dish is filtered out", () => {
  const result = dietFilter([{ name: "Egg Curry" }], "vegetarian");
  assert.strictEqual(result.length, 0);
});

test("vegetarian: vernacular egg dish with no English egg word is filtered out (regression: Dimer Devil / Dimer Dalna bug)", () => {
  const dishes = [{ name: "Dimer Devil" }, { name: "Dimer Dalna" }];
  const result = dietFilter(dishes, "vegetarian");
  assert.strictEqual(result.length, 0, "both Bengali egg dishes should be filtered for vegetarian");
});

test("vegetarian: dish tagged with egg protein field is filtered out even without an egg word in the name (regression: Shakshuka bug)", () => {
  const result = dietFilter([{ name: "Shakshuka", protein: "eggs" }], "vegetarian");
  assert.strictEqual(result.length, 0);
});

test("vegetarian: dish containing 'Kanda' (onion) is NOT wrongly filtered as egg (regression guard: 'anda' substring false positive)", () => {
  const dishes = [{ name: "Kanda Poha" }, { name: "Kanda Bhaji" }];
  const result = dietFilter(dishes, "vegetarian");
  assert.strictEqual(result.length, 2, "onion dishes must not be caught by an 'anda' (egg) substring match");
});

test("eggetarian: egg dish is allowed through (eggetarian permits eggs, only vegetarian/vegan/jain exclude them)", () => {
  const result = dietFilter([{ name: "Egg Curry" }], "eggetarian");
  assert.strictEqual(result.length, 1);
});

test("eggetarian: meat is still filtered out", () => {
  const result = dietFilter([{ name: "Chicken Curry" }], "eggetarian");
  assert.strictEqual(result.length, 0);
});

// ── dietFilter: dairy (vegan) ──
test("vegan: paneer/ghee/butter/cheese dishes are filtered out", () => {
  const dishes = [{ name: "Paneer Butter Masala" }, { name: "Ghee Rice" }, { name: "Cheese Toast" }];
  const result = dietFilter(dishes, "vegan");
  assert.strictEqual(result.length, 0);
});

test("vegetarian: paneer is NOT filtered (only vegan excludes dairy)", () => {
  const result = dietFilter([{ name: "Paneer Butter Masala" }], "vegetarian");
  assert.strictEqual(result.length, 1);
});

// ── dietFilter: jain ──
test("jain: root vegetables named anywhere in the dish combo are filtered out", () => {
  const dishes = [{ name: "Jeera Aloo" }, { name: "Onion Salad" }, { name: "Beetroot Curry" }];
  const result = dietFilter(dishes, "jain");
  assert.strictEqual(result.length, 0);
});

test("jain: a dish with no root vegetables passes through", () => {
  const result = dietFilter([{ name: "Moong Dal Khichdi" }], "jain");
  assert.strictEqual(result.length, 1);
});

// ── dietMismatchInText: the deterministic pre-check on typed ingredients ──
test("vegetarian profile typing meat is flagged as a mismatch", () => {
  const result = dietMismatchInText("chicken, rice, onion", "vegetarian");
  assert.strictEqual(result, "chicken");
});

test("vegetarian profile typing only vegetables is not flagged", () => {
  const result = dietMismatchInText("onion, tomato, rice", "vegetarian");
  assert.strictEqual(result, null);
});

test("eggetarian profile typing egg is NOT flagged (eggetarian permits eggs)", () => {
  const result = dietMismatchInText("egg, rice, onion", "eggetarian");
  assert.strictEqual(result, null);
});

test("vegan profile typing a dairy word is flagged as a mismatch", () => {
  const result = dietMismatchInText("paneer, rice", "vegan");
  assert.strictEqual(result, "paneer");
});

test("non-vegetarian profile is never flagged regardless of input", () => {
  const result = dietMismatchInText("chicken, egg, paneer, fish", "non-vegetarian");
  assert.strictEqual(result, null);
});
