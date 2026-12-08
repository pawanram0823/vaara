// The 2027 calendar maker (calendar-2027.html): the short flow stays short, and every
// element the script reaches for is on the page. A missing id fails silently in a browser
// (the whole script stops at the first addEventListener on null), so it is checked here.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "calendar-2027.html"), "utf8");
const script = (html.match(/<script>([\s\S]*?)<\/script>/g) || []).join("\n");
const section = (id) => {
  const m = new RegExp('<section[^>]*id="' + id + '"[\\s\\S]*?</section>').exec(html);
  assert.ok(m, "section " + id + " is on the page");
  return m[0];
};

test("every $(\"id\") the script uses has an element, or is guarded", () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const made = new Set(["add-photos-btn", "add-more-btn"]); // drawn by the script itself
  const guarded = new Set(["prog-fill", "prog-month-label", "prog-pct"]); // updateProgress returns early without them
  const missing = [...new Set([...script.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]))]
    .filter((id) => !ids.has(id) && !made.has(id) && !guarded.has(id));
  assert.deepStrictEqual(missing, []);
});

test("no id is used twice", () => {
  const all = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const dup = all.filter((id, i) => all.indexOf(id) !== i);
  assert.deepStrictEqual(dup, []);
});

test("the landing shows both ways in, side by side, before the sample: photos (up to 48) or month by month", () => {
  const s0 = section("s0").replace(/<details[\s\S]*?<\/details>/, "");
  const ways = /<div class="q-ways">([\s\S]*?)<\/div>/.exec(s0);
  assert.ok(ways, "the two ways sit together");
  assert.strictEqual((s0.match(/class="btn[ "]/g) || []).length, 2, "exactly two buttons on the first screen");
  assert.match(ways[1], /id="go1"[^>]*><span class="q-way-t">Pick my photos<\/span><small>Up to 48, max 4 a month\. Rearrange after\.<\/small>/);
  assert.match(ways[1], /id="go-month"[^>]*><span class="q-way-t">Go month by month</);
  assert.ok(s0.indexOf('class="q-ways"') < s0.indexOf("<figure"), "both buttons come before the sample picture");
  assert.match(script, /\$\("go1"\)\.addEventListener\("click", function \(\) \{[^}]*pickYear\(\)/);
  assert.match(script, /\$\("go-month"\)\.addEventListener\("click", function \(\) \{[^}]*show\(1\)/);
});

test("picked photos are capped at 48 and extras fill months with room, up to 4 a month", () => {
  assert.match(script, /files\.length - 48\)/);
  assert.match(script, /if \(over\) files = files\.slice\(0, 48\)/);
  assert.match(script, /count\(em\) < 4 && \(best < 0 \|\| count\(em\) < count\(best\)\)/);
  assert.match(script, /var unused = rest\.length \+ over;/);
});

test("the result screen carries the pay buttons, so nobody needs another screen to pay", () => {
  const s3 = section("s3");
  assert.match(s3, /id="q-print"/);
  assert.match(s3, /id="q-pdf"/);
  assert.match(s3, /&#8377;99/);
  assert.match(s3, /&#8377;49/);
  assert.match(script, /\$\("q-print"\)[\s\S]{0,200}\$\("dl"\)\.click\(\)/);
  assert.match(script, /\$\("q-pdf"\)[\s\S]{0,200}\$\("dlD"\)\.click\(\)/);
});

test("picking photos from the landing ends on the result, with a cover photo", () => {
  assert.match(script, /if \(bulkFrom === 1\) renderMonthView\(\); else \{ show\(3\); \}/);
  assert.match(script, /if \(!cv\.photos\.length && months\.length\)/);
});

test("the month screen no longer asks for the size or the whole year's photos and dates", () => {
  const s1 = section("s1");
  assert.doesNotMatch(s1, /data-size=/);
  assert.doesNotMatch(s1, /id="bulk-btn"/);
  assert.doesNotMatch(s1, /id="ad-panel"/);
});

test("the page copy has no em or en dashes", () => {
  const text = html.replace(/<script>[\s\S]*?<\/script>/g, "").replace(/<style>[\s\S]*?<\/style>/g, "");
  assert.doesNotMatch(text, /[–—]/);
});

test("the result screen keeps the extras folded under More, so the pay buttons stand out", () => {
  const s3 = section("s3");
  const fold = /<details class="q-more q-extras">\s*<summary>More<\/summary>([\s\S]*?)<\/details>/.exec(s3);
  assert.ok(fold, "a More fold is on the result screen");
  for (const id of ["to-table", "to-wall", "to-dates"]) {
    assert.ok(fold[1].includes('id="' + id + '"'), id + " sits inside More");
  }
  const outside = s3.replace(fold[0], "");
  const visible = (outside.match(/<button\b/g) || []).length;
  assert.ok(visible <= 11, "at most 11 buttons outside More on the result screen, found " + visible);
});

// 7 Dec 2026: the pay button sent the calendar tab itself to Razorpay. window.open(..., "noopener")
// returns null every time, so the "else go there in this tab" branch always ran too.
test("the pay button keeps the calendar tab: no noopener feature on window.open, and a way back to the paid box", () => {
  const open = /function openPay\(kind\) \{([\s\S]*?)\n  \}/.exec(script);
  assert.ok(open, "openPay is on the page");
  assert.doesNotMatch(open[1], /window\.open\([^)]*noopener/);
  assert.match(open[1], /if \(w\) \{ try \{ w\.opener = null; \} catch \(e\) \{\} \}\s*else window\.location\.href = url;/);
  assert.match(open[1], /lsSet\(PENDING_KEY, kind \+ "\|" \+ Date\.now\(\)\)/);
  assert.match(script, /if \(any\) resumePay\(\);/);
});

test("owner downloads go through the server check with the private key, and say so on the page", () => {
  assert.match(script, /payCall\(\{ action: "owner", key: k \}\)/);
  assert.match(script, /payCall\(\{ action: "verify", token: lsGet\(TOKEN_KEY\), key: ownerKey\(\) \}\)/);
  assert.match(script, /lsGet\("vaara_cal27_stats_key"\)/);
  assert.match(section("s4"), /id="owner-note" hidden/);
});

// 8 Dec 2026: Pawan could not move a photo from one month to another; only within a month.
test("a picked photo can move to another month, and a full month swaps instead of losing a photo", () => {
  const row = /<div id="sel-row" hidden>([\s\S]*?)<\/div>\s*<\/div>|<div id="sel-row" hidden>([\s\S]*?)id="rm-selected"/.exec(html);
  assert.ok(row && /id="mv-selected"/.test(row[0]), "the move picker sits with the size buttons for the picked photo");
  const mv = /\$\("mv-selected"\)\.addEventListener\("change", function \(\) \{([\s\S]*?)\n  \}\);/.exec(script);
  assert.ok(mv, "the move picker does something");
  assert.match(mv[1], /if \(tm\.photos\.length < 4\) \{ m\.photos\.splice\(selCell, 1\); tm\.photos\.push\(p\);/);
  assert.match(mv[1], /tm\.photos\[tm\.photos\.length - 1\] = p; m\.photos\[selCell\] = q;/);
  assert.match(mv[1], /savePhotos\(activeMo\); savePhotos\(to\);/);
});
