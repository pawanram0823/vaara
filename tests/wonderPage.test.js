// Wonder Missions page: every file it links to exists, and it keeps the promises it makes.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "wonder.html"), "utf8");

test("every local link, download and image on the wonder page exists", () => {
  const refs = [...html.matchAll(/(?:href|src)="([^"#:]+?)"/g)].map(m => m[1]).filter(r => !r.startsWith("//"));
  assert.ok(refs.length >= 8);
  for (const r of new Set(refs)) assert.ok(fs.existsSync(path.join(root, r)), "missing " + r);
});

test("the wonder page links to Pip's Post and carries no em dash", () => {
  assert.ok(html.includes('href="pips-post.html"'));
  assert.ok(!html.includes("—"));
});

test("the three level PDFs add up to the all-in-one PDF minus its tracker page", () => {
  const pages = f => (fs.readFileSync(path.join(root, "wonder", f)).toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
  const l = [1, 2, 3].map(n => pages(fs.readdirSync(path.join(root, "wonder")).find(f => f.includes("Level-" + n))));
  assert.strictEqual(l.reduce((a, b) => a + b, 0) + 1, pages("Wonder-Missions-All.pdf"));
});

test("div balance", () => {
  assert.strictEqual((html.match(/<div/g) || []).length, (html.match(/<\/div>/g) || []).length);
});
