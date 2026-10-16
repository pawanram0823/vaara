// Helper: returns the full app source (index.html + all JS files) as a single
// string, exactly as the browser sees it when all <script src="..."> tags have
// loaded. Tests that regex-match or extract functions from the source can use
// this instead of reading index.html alone.
//
// Before the modular split, everything lived in one <script> block inside
// index.html. Now the JS lives in separate files under js/, but the tests
// still need to search the same source text. This concatenates them in load
// order so existing regex patterns keep working.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");

// Read index.html
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

// Extract CSS file paths from <link rel="stylesheet" href="/css/..."> tags
const cssTags = html.match(/<link rel="stylesheet" href="\/css\/[^"]+"/g) || [];
const cssPaths = cssTags.map(tag => {
  const m = tag.match(/href="(\/css\/[^"]+)"/);
  return m ? m[1] : null;
}).filter(Boolean);

// Concatenate all CSS file contents
const cssSource = cssPaths.map(p => {
  const filePath = path.join(root, p);
  return fs.readFileSync(filePath, "utf8");
}).join("\n");

// Extract the JS file paths from <script src="/js/..."> tags, in order
const scriptTags = html.match(/<script src="\/js\/[^"]+"><\/script>/g) || [];
const jsPaths = scriptTags.map(tag => {
  const m = tag.match(/src="(\/js\/[^"]+)"/);
  return m ? m[1] : null;
}).filter(Boolean);

// Concatenate all JS file contents
const jsSource = jsPaths.map(p => {
  const filePath = path.join(root, p);
  return fs.readFileSync(filePath, "utf8");
}).join("\n");

// Build the full source: HTML + CSS + all JS (as if everything were inline)
const fullSource = html + "\n<style>\n" + cssSource + "\n</style>\n<script>\n" + jsSource + "\n</script>\n";

module.exports = { html, cssSource, jsSource, fullSource };
