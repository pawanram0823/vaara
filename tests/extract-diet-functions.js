// Extracts the diet-safety functions (MEAT_WORDS, dietFilter,
// dietMismatchInText) directly out of index.html's source text and
// evaluates them in an isolated context. Deliberately NOT refactoring
// index.html to import from a shared module -- that's a real structural
// change to a single 7000+ line file that's live in production, and the
// risk of that refactor breaking something else outweighs the benefit
// here. This gets real, run-the-actual-code test coverage without
// touching index.html's structure at all.
//
// If either function's source is ever moved or renamed in index.html,
// this will fail loudly at extraction time (a clear "could not find
// function X" error) rather than silently testing stale copied code.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function extractBlock(source, startMarker, label) {
  const startIdx = source.indexOf(startMarker);
  if (startIdx === -1) throw new Error(`Could not find ${label} in index.html -- has it moved or been renamed?`);
  // Walk forward from the opening brace, tracking nesting depth, to find
  // this specific block's actual closing brace rather than the first "}"
  // (which would usually be the wrong one, given real code nesting).
  const braceStart = source.indexOf("{", startIdx);
  let depth = 0;
  for (let i = braceStart; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(startIdx, i + 1);
    }
  }
  throw new Error(`Could not find closing brace for ${label}`);
}

function extractArray(source, startMarker, label) {
  const startIdx = source.indexOf(startMarker);
  if (startIdx === -1) throw new Error(`Could not find ${label} in index.html -- has it moved or been renamed?`);
  const endIdx = source.indexOf("];", startIdx);
  if (endIdx === -1) throw new Error(`Could not find end of ${label}`);
  return source.slice(startIdx, endIdx + 2);
}

function loadDietFunctions() {
  const source = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const meatWords = extractArray(source, "const MEAT_WORDS = [", "MEAT_WORDS");
  const dietFilter = extractBlock(source, "function dietFilter(dishes, diet) {", "dietFilter");
  const dietMismatch = extractBlock(source, "function dietMismatchInText(text, diet){", "dietMismatchInText");
  // dietFilter calls stripNegations ("(no onion)" must not count as onion)
  const stripNeg = extractBlock(source, "function stripNegations(text){", "stripNegations");

  const sandbox = {};
  vm.createContext(sandbox);
  // const/let declarations don't attach to the vm context object the way
  // function declarations and var do -- swap to var purely for this
  // extraction so MEAT_WORDS is reachable from the sandbox object after
  // running. Doesn't touch the actual index.html source at all.
  const meatWordsAsVar = meatWords.replace("const MEAT_WORDS", "var MEAT_WORDS");
  vm.runInContext(`${meatWordsAsVar}\n${stripNeg}\n${dietFilter}\n${dietMismatch}`, sandbox);
  return sandbox;
}

module.exports = { loadDietFunctions };
