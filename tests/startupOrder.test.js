const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { fullSource: html } = require("./_source");

// After the modular split, init.js is the LAST script loaded — all
// functions and consts from every other file exist by the time it runs.
// The old setTimeout(launchApp, 0) deferral is no longer needed (and in
// fact broke things: setTimeout(0) can fire between script file fetches).
// Now launchApp() is called synchronously from init.js.

test("init.js is the last script loaded", () => {
  // Read index.html directly (not fullSource) to check script order
  const indexHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const scripts = indexHtml.match(/<script src="\/js\/[^"]+"><\/script>/g) || [];
  assert.ok(scripts.length > 0, "no local scripts found");
  const last = scripts[scripts.length - 1];
  assert.ok(last.includes("init.js"), "init.js must be the last script: got " + last);
});

test("init calls launchApp for returning users", () => {
  const init = html.slice(html.indexOf("(function init(){"));
  const block = init.slice(0, init.indexOf("initGoogleSignIn();"));
  assert.ok(block.includes("launchApp()"), "returning-user path must call launchApp");
});

test("DISH_DESC is available before init runs (init.js loads last)", () => {
  // DISH_DESC is in a file that loads before init.js
  assert.ok(html.indexOf("const DISH_DESC") < html.indexOf("(function init(){"),
    "DISH_DESC must be declared before the init IIFE");
});
