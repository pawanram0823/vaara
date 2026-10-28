"use strict";
// Static checks on the family calendar page. The browser test (calendarPage.test.js)
// proves it works; these catch the quiet failures: a missing id, a broken script,
// an unbalanced tag, or text that breaks the house style.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "calendar.html"), "utf8");

test("calendar page has no em or en dashes and is noindex", () => {
  assert.ok(!/[\u2013\u2014]/.test(html));
  assert.ok(/name="robots" content="noindex"/.test(html));
});

test("every id the script looks up exists in the page or in a template string", () => {
  const used = [...html.matchAll(/\$\("([^"]+)"\)/g)].map(m => m[1]);
  assert.ok(used.length > 20, "the lookup pattern is still being found");
  for (const id of new Set(used)) assert.ok(html.includes('id="' + id + '"'), "missing id " + id);
});

test("calendar page script parses and div tags balance", () => {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.strictEqual(scripts.length, 1);
  new Function(scripts[0]);
  assert.strictEqual((html.match(/<div\b/g) || []).length, (html.match(/<\/div>/g) || []).length);
});

test("it loads the shared core from the same site, and that file exists", () => {
  assert.ok(html.includes('<script src="/calendar-core.js"></script>'));
  assert.ok(fs.existsSync(path.join(__dirname, "..", "calendar-core.js")));
});

test("the only outside script is one pinned spreadsheet reader, loaded on demand", () => {
  const external = [...html.matchAll(/https:\/\/(?:cdnjs|cdn\.jsdelivr|unpkg)[^"'\s]*/g)].map(m => m[0]);
  assert.deepStrictEqual(external, ["https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"]);
});

test("every piece of user supplied text goes through esc() before it reaches innerHTML", () => {
  // Names, titles and notes come from people and from files. These are the
  // places they are written into the page; each must be wrapped.
  const raw = [
    /<\/span>' \+ d\.names\.p1/, /d\.names\.p2 \+ '<\/div>/, /' \+ e\.title \+/, /' \+ it\.title \+/,
    /nm\(m\) \+ ": free"/, /nm\(m\) \+ ": busy/, /value="' \+ d\.names/, /value="' \+ d\.child/,
  ];
  for (const r of raw) assert.ok(!r.test(html), "unescaped text: " + r);
});
