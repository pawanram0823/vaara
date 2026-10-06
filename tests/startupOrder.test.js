const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const html = fs.readFileSync(__dirname + "/../index.html", "utf8");

// Regression: launchApp() used to be called synchronously from the init IIFE,
// before later top-level consts (e.g. DISH_DESC) existed. renderPlan() threw,
// the init try/catch swallowed it, and the rest of launchApp() never ran.
test("init defers launchApp() until the whole script has loaded", () => {
  const init = html.slice(html.indexOf("(function init(){"));
  const block = init.slice(0, init.indexOf("initGoogleSignIn();"));
  assert.ok(block.includes("setTimeout(launchApp, 0)"), "returning-user path must defer launchApp");
  assert.ok(!/^\s*launchApp\(\);\s*$/m.test(block), "must not call launchApp() synchronously inside init");
});

test("DISH_DESC (used while rendering the plan) is declared after init, which is why the call must be deferred", () => {
  assert.ok(html.indexOf("(function init(){") < html.indexOf("const DISH_DESC"));
});
