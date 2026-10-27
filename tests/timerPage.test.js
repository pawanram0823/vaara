"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "timer.html"), "utf8");

test("timer page has no em or en dashes and is noindex", () => {
  assert.ok(!/[\u2013\u2014]/.test(html));
  assert.ok(/name="robots" content="noindex"/.test(html));
});

test("every getElementById target exists", () => {
  const used = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map(m => m[1]);
  for (const id of new Set(used)) assert.ok(html.includes('id="' + id + '"'), "missing id " + id);
});

test("timer page script parses and div tags balance", () => {
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  new Function(script);
  const open = (html.match(/<div\b/g) || []).length;
  const close = (html.match(/<\/div>/g) || []).length;
  assert.strictEqual(open, close);
});

test("timer links to the Wonder page, which exists", () => {
  assert.ok(html.includes('href="wonder.html"'));
  assert.ok(fs.existsSync(path.join(__dirname, "..", "wonder.html")));
});
