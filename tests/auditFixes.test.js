// Regression tests for the 7 Oct 2026 audit fixes that live in index.html.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

test("no false 'SAVE' badge on the India quarterly card (Rs 299 is more than 3 x Rs 99)", () => {
  assert.ok(!html.includes("SAVE ₹298"), "the old SAVE ₹298 badge is back");
  // The US card's $12 vs 3 x $5 saving is real and stays.
  assert.ok(html.includes("SAVE $3"));
});

test("protein 'On target' needs the day to actually reach the target", () => {
  assert.ok(!/pct>=95\?`<span class="ptag"[^>]*>✓ On target/.test(html), "95% still counts as On target");
  // 7 Oct: also requires a target to exist (no default target any more)
  assert.match(html, /const metTarget=hasTarget&&\(d\.totalProtein\|\|0\)>=effectiveTarget;/);
  assert.match(html, /metTarget\?`<span class="ptag"[^>]*>✓ On target/);
});

test("every protein top-up shopping name has a quantity", () => {
  const m = html.match(/const QTY_BASE=\{([\s\S]*?)\n\};/);
  assert.ok(m, "QTY_BASE not found");
  const keys = new Set([...m[1].matchAll(/"([^"]+)":\[/g)].map(x => x[1]));
  const addon = html.match(/const PROTEIN_ADDON_SHOP_NAME = \{([\s\S]*?)\};/);
  assert.ok(addon, "PROTEIN_ADDON_SHOP_NAME not found");
  const names = [...addon[1].matchAll(/:\s*"([^"]+)"/g)].map(x => x[1]);
  assert.ok(names.length > 0);
  const missing = names.filter(n => !keys.has(n));
  assert.deepStrictEqual(missing, []);
});

test("phone tap targets: meal icons and links carry the tap class and CSS enlarges it", () => {
  assert.match(html, /@media\(max-width:600px\)\{[\s\S]*?\.tap\{[^}]*min-height:36px/);
  assert.ok((html.match(/class="tap/g) || []).length >= 9);
  assert.match(html, /\.bb-link\{display:inline-flex[^}]*min-height:36px/);
});

test("live-site check no longer looks for the removed 'Try Vaara' button", () => {
  const e2e = fs.readFileSync(path.join(__dirname, "..", "scripts", "e2e-check.js"), "utf8");
  assert.ok(!/button:has-text\("Try Vaara"\)/.test(e2e));
  assert.ok(!html.includes("Try Vaara"), "page and check must agree");
});
