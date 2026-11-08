// The admin "send a test notification" page. Proves the page's own behaviour with the
// send-push function stubbed. It does NOT prove a real push reaches a real phone.
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "..", "push-test.html");

test("page is noindex and never stores the key", () => {
  const html = fs.readFileSync(file, "utf8");
  assert.match(html, /name="robots" content="noindex/);
  assert.ok(!/localStorage|sessionStorage|document\.cookie/.test(html));
});

test("inline script parses", () => {
  const html = fs.readFileSync(file, "utf8");
  const js = html.match(/<script>([\s\S]*)<\/script>/)[1];
  new Function(js);
});

test("sends to one email only, and explains each reply", async (t) => {
  let chromium;
  try { ({ chromium } = require("playwright")); } catch (e) { return t.skip("no playwright"); }
  let browser;
  for (const exe of [undefined, "/opt/pw-browsers/chromium"]) {
    try { browser = await chromium.launch(exe ? { executablePath: exe } : {}); break; } catch (e) {}
  }
  if (!browser) return t.skip("no chromium");

  const calls = [];
  let reply = { status: 200, body: '{"sent":1,"failed":0,"expired":0,"details":[]}' };
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/.netlify/functions/send-push")) {
      let b = ""; req.on("data", c => (b += c)); req.on("end", () => {
        calls.push({ url: req.url, body: JSON.parse(b || "{}") });
        res.writeHead(reply.status); res.end(reply.body);
      });
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, r));
  const page = await browser.newPage();
  const errors = []; page.on("pageerror", e => errors.push(String(e)));
  try {
    await page.goto("http://localhost:" + server.address().port + "/");
    const out = () => page.textContent("#out");

    await page.fill("#key", "k1");
    await page.click("#go");
    assert.match(await out(), /her email/i);          // no email: blocked
    assert.strictEqual(calls.length, 0);               // and nothing was sent

    await page.fill("#email", "Her@Email.com ");
    await page.click("#go");
    await page.waitForFunction(() => /Sent to 1 phone/.test(document.getElementById("out").textContent));
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].body.email, "her@email.com");
    assert.ok(calls[0].url.includes("key=k1"));

    reply = { status: 200, body: '{"sent":0,"failed":0,"expired":0,"details":[]}' };
    await page.click("#go");
    await page.waitForFunction(() => /Nobody is subscribed/.test(document.getElementById("out").textContent));

    reply = { status: 401, body: "Unauthorized" };
    await page.click("#go");
    await page.waitForFunction(() => /Wrong admin key/.test(document.getElementById("out").textContent));

    reply = { status: 200, body: '{"sent":0,"failed":0,"expired":1,"details":[]}' };
    await page.click("#go");
    await page.waitForFunction(() => /out of date/.test(document.getElementById("out").textContent));

    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});
