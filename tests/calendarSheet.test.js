// Reading a school's Google Sheet from a pasted link. The link is typed by a stranger and the
// server fetches it, so most of these tests are about what is refused. They do NOT prove a real
// Google sheet downloads (the fetch is faked), only that the rules around the fetch hold.
const test = require("node:test");
const assert = require("node:assert");
const lib = require("../netlify/functions/_sheet-fetch.js");
const fn = require("../netlify/functions/calendar-sheet.js");

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde"; // a made-up sheet id
const XLSX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("fake workbook")]);

test("links: a Google Sheets link gives its id, whatever tab or extras are on the end", () => {
  assert.equal(lib.parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=291461478#gid=291461478`).id, ID);
  assert.equal(lib.parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}`).id, ID);
  assert.equal(lib.parseSheetUrl(`  docs.google.com/spreadsheets/d/${ID}/edit  `).id, ID, "no https:// is fine, spaces are trimmed");
});

test("links: anything that is not a docs.google.com sheet is refused", () => {
  const bad = [
    "", "   ", "hello", null, undefined,
    `http://docs.google.com/spreadsheets/d/${ID}/edit`,
    `https://docs.google.com.evil.com/spreadsheets/d/${ID}/edit`,
    `https://docs.google.com@evil.com/spreadsheets/d/${ID}/edit`,
    `https://user:pw@docs.google.com/spreadsheets/d/${ID}/edit`,
    `https://evil.com/spreadsheets/d/${ID}/edit`,
    `https://docs.google.com:8443/spreadsheets/d/${ID}/edit`,
    `https://docs.google.com/document/d/${ID}/edit`,
    `https://docs.google.com/spreadsheets/d/short/edit`,
    `https://docs.google.com/spreadsheets/d/${ID}%2F..%2F..`,
    "https://169.254.169.254/spreadsheets/d/" + ID,
    "https://localhost/spreadsheets/d/" + ID,
    "https://docs.google.com/spreadsheets/d/" + "a".repeat(200),
  ];
  bad.forEach(x => assert.equal(lib.parseSheetUrl(x).error, "bad_link", String(x).slice(0, 60)));
});

test("fetch address is built from the id alone, nothing else from the link reaches Google", () => {
  assert.equal(lib.exportUrl(ID), `https://docs.google.com/spreadsheets/d/${ID}/export?format=xlsx`);
});

test("redirects may only land on Google hosts", () => {
  assert.equal(lib.hostAllowed("docs.google.com", true), true);
  assert.equal(lib.hostAllowed("evil.com", true), false);
  assert.equal(lib.hostAllowed("accounts.google.com", true), false, "the first hop must be docs.google.com exactly");
  assert.equal(lib.hostAllowed("doc-0g-9c-sheets.googleusercontent.com", false), true);
  assert.equal(lib.hostAllowed("accounts.google.com", false), true);
  ["evil.com", "google.com.evil.com", "evilgoogle.com", "googleusercontent.com.evil.com", "127.0.0.1", ""].forEach(h => assert.equal(lib.hostAllowed(h, false), false, h));
});

test("fetch: a real workbook comes back, an HTML sign-in page is called private", async () => {
  let asked;
  lib._setFetcherForTest(async (u) => { asked = u; return XLSX; });
  const ok = await lib.fetchSheet(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=1&secret=x`);
  assert.equal(Buffer.isBuffer(ok.data), true);
  assert.equal(asked, lib.exportUrl(ID), "only the export address for that id was fetched");
  lib._setFetcherForTest(async () => Buffer.from("<!DOCTYPE html><html>Sign in</html>"));
  assert.equal((await lib.fetchSheet(`https://docs.google.com/spreadsheets/d/${ID}/edit`)).error, "private");
  lib._setFetcherForTest(async () => Buffer.alloc(0));
  assert.equal((await lib.fetchSheet(`https://docs.google.com/spreadsheets/d/${ID}/edit`)).error, "private");
});

test("fetch: failures give a plain reason code, and a bad link never reaches the network", async () => {
  let called = 0;
  lib._setFetcherForTest(async () => { called++; throw Object.assign(new Error("x"), { code: "timeout" }); });
  assert.equal((await lib.fetchSheet(`https://docs.google.com/spreadsheets/d/${ID}/edit`)).error, "timeout");
  lib._setFetcherForTest(async () => { called++; throw Object.assign(new Error("x"), { code: "too_big" }); });
  assert.equal((await lib.fetchSheet(`https://docs.google.com/spreadsheets/d/${ID}/edit`)).error, "too_big");
  lib._setFetcherForTest(async () => { called++; throw Object.assign(new Error("blocked"), { code: "EBLOCKED" }); });
  assert.equal((await lib.fetchSheet(`https://docs.google.com/spreadsheets/d/${ID}/edit`)).error, "private");
  lib._setFetcherForTest(async () => { called++; throw new Error("boom"); });
  assert.equal((await lib.fetchSheet(`https://docs.google.com/spreadsheets/d/${ID}/edit`)).error, "unreachable");
  const before = called;
  assert.equal((await lib.fetchSheet("https://evil.com/x")).error, "bad_link");
  assert.equal(called, before, "no fetch for a refused link");
});

const post = (body, headers) => fn.handler({ httpMethod: "POST", headers: headers || {}, body: JSON.stringify(body) });

test("function: returns the workbook as base64, refuses other origins and other methods", async () => {
  fn._resetLimitForTest();
  lib._setFetcherForTest(async () => XLSX);
  const r = await post({ url: `https://docs.google.com/spreadsheets/d/${ID}/edit` }, { origin: "http://localhost:8888" });
  assert.equal(r.statusCode, 200);
  assert.equal(Buffer.from(JSON.parse(r.body).data, "base64").equals(XLSX), true);
  assert.equal((await post({ url: "x" }, { origin: "https://evil.example" })).statusCode, 403);
  assert.equal((await fn.handler({ httpMethod: "GET", headers: {} })).statusCode, 405);
  assert.equal((await fn.handler({ httpMethod: "POST", headers: {}, body: "{nope" })).statusCode, 400);
  const bad = await post({ url: "https://evil.com/x" });
  assert.equal(JSON.parse(bad.body).error, "bad_link");
});

test("function: one address cannot be used to hammer Google, and the kill switch works", async () => {
  fn._resetLimitForTest();
  lib._setFetcherForTest(async () => XLSX);
  let last;
  for (let i = 0; i < 22; i++) last = JSON.parse((await post({ url: `https://docs.google.com/spreadsheets/d/${ID}/edit` }, { "x-nf-client-connection-ip": "9.9.9.9" })).body);
  assert.equal(last.error, "slow_down");
  fn._resetLimitForTest();
  process.env.CALENDAR_PARSE_KILL_SWITCH = "1";
  try { assert.equal(JSON.parse((await post({ url: "x" })).body).error, "switched_off"); } finally { delete process.env.CALENDAR_PARSE_KILL_SWITCH; }
});

test("the private link is never written to the log or the reply", async () => {
  fn._resetLimitForTest();
  const logged = [];
  const orig = console.log; console.log = (...a) => logged.push(a.join(" "));
  try {
    lib._setFetcherForTest(async () => Buffer.from("nope"));
    const r = await post({ url: `https://docs.google.com/spreadsheets/d/${ID}/edit?token=SECRETVALUE` });
    assert.ok(!r.body.includes(ID) && !r.body.includes("SECRETVALUE"));
  } finally { console.log = orig; }
  assert.ok(logged.length > 0 && logged.every(l => !l.includes(ID) && !l.includes("SECRETVALUE")), logged.join("|"));
});
