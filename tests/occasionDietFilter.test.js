const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function extractFunction(name) {
  const re = new RegExp(`function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n\\}`);
  const match = source.match(re);
  if (!match) throw new Error(`Could not find function ${name}`);
  return match[0];
}
function extractConst(name) {
  const re = new RegExp(`const ${name} = \\[[\\s\\S]*?\\];`);
  const match = source.match(re);
  if (!match) throw new Error(`Could not find const ${name}`);
  return match[0].replace(`const ${name}`, `var ${name}`);
}

const snippet = [
  extractConst("MEAT_WORDS"),
  extractFunction("dietMismatchInText"),
].join("\n");

const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(snippet, sandbox);

test("occasion menu filtering: Panchamrit (milk-curd-ghee-honey) is flagged as a mismatch for vegan", () => {
  const result = sandbox.dietMismatchInText("Panchamrit (milk-curd-ghee-honey-jaggery, sipped)", "vegan");
  assert.ok(result, "expected a dairy/honey word to be flagged, got null");
});

test("occasion menu filtering: same Panchamrit is fine for a regular vegetarian (dairy allowed, no meat/egg)", () => {
  const result = sandbox.dietMismatchInText("Panchamrit (milk-curd-ghee-honey-jaggery, sipped)", "vegetarian");
  assert.strictEqual(result, null);
});

test("occasion menu filtering: a real meat dish is flagged for vegetarian", () => {
  const result = sandbox.dietMismatchInText("Chicken Cafreal", "vegetarian");
  assert.ok(result);
});

test("occasion menu filtering: a real meat dish is fine for non-veg", () => {
  const result = sandbox.dietMismatchInText("Chicken Cafreal", "nonveg");
  assert.strictEqual(result, null);
});

test("occasion menu filtering: honey alone (not just dairy) is now caught for vegan", () => {
  const result = sandbox.dietMismatchInText("Honey Chilli Potato", "vegan");
  assert.strictEqual(result, "honey");
});
