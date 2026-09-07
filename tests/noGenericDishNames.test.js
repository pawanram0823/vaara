const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

// Direct feedback: "I don't want any generic dish names ever." Poriyal,
// Sambar, Rasam, Dal, Sabzi, Palya (Kannada), Vepudu (Telugu), Thoran
// (Kerala), and Kootu are all category words (a type of dry vegetable
// dish, a type of dal-based curry, a type of tamarind soup...) -- not
// dishes anyone can actually cook from. "Beans Poriyal" and "Moong Dal"
// tell you what to make; bare "Poriyal" and "Dal" don't.
//
// This scans the raw index.html source for any of these words appearing
// as their own standalone " + "-delimited segment in a combo string --
// exactly the pattern fixed across 84 (Poriyal/Sambar/Rasam) + 164
// (Dal/Sabzi/Palya/Vepudu/Thoran/Kootu) places across two passes. It does
// NOT flag `course:"Poriyal"` category labels (legitimate headers, not
// dish names) or compound names like "Sambar Rice" or "Moong Dal
// Khichdi" (real, specific dishes) -- only an exact bare segment match.
function findBareGenericDishes() {
  const source = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const GENERIC_WORDS = ["Poriyal", "Sambar", "Rasam", "Dal", "Sabzi", "Palya", "Vepudu", "Thoran", "Kootu"];
  const comboStringPattern = /"[^"]*\+[^"]*"/g;
  const offenders = [];
  let match;
  while ((match = comboStringPattern.exec(source)) !== null) {
    const inner = match[0].slice(1, -1);
    const segments = inner.split(" + ");
    for (const seg of segments) {
      const core = seg.split("|")[0].trim();
      if (GENERIC_WORDS.includes(core)) {
        offenders.push({ combo: match[0], word: core });
      }
    }
  }
  return offenders;
}

test("no bare generic dish names (Poriyal/Sambar/Rasam/Dal/Sabzi/Palya/Vepudu/Thoran/Kootu) exist as standalone menu segments", () => {
  const offenders = findBareGenericDishes();
  if (offenders.length > 0) {
    const preview = offenders.slice(0, 5).map(o => `  ${o.word} in ${o.combo}`).join("\n");
    assert.fail(`Found ${offenders.length} bare generic dish name(s) -- every one needs a specific variety (e.g. "Beans Poriyal", not "Poriyal"):\n${preview}${offenders.length > 5 ? "\n  ..." : ""}`);
  }
});
