// Browser harness for tests that need the real inline script of index.html
// (plan generation, nutrition, saving). Loads the page from a tiny local
// static server, with network functions stubbed. Skips (not fails) when no
// Chromium is available, so `npm test` still works on a plain machine.
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const BASE_PROFILE = {
  name: "Tester", city: "bangalore", diet: "vegetarian", cuisine: ["south-indian"], heaviness: "medium",
  dinnerCarb: "either", staple: "both", leftoverAware: "off", pantryStockup: "no", batterPrep: "no",
  soloQuickMode: "no", meals: ["breakfast", "lunch", "dinner"], proteinTarget: 80, eggStyle: "any",
  eggCount: "3", customBfast: [], customLunch: [], customDinner: [], avoid: [],
  email: "t@example.com", isGuest: false,
};

async function start() {
  let chromium;
  try { ({ chromium } = require("playwright")); } catch (e) { return null; }
  const server = http.createServer((req, res) => {
    const u = req.url.split("?")[0];
    if (u.startsWith("/.netlify/functions/")) { res.writeHead(200, { "Content-Type": "application/json" }); return res.end('{"ok":true}'); }
    const f = path.join(root, u === "/" ? "index.html" : u);
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": f.endsWith(".html") ? "text/html" : f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  let browser;
  const candidates = [undefined, "/opt/pw-browsers/chromium"];
  for (const exe of candidates) {
    try { browser = await chromium.launch(exe ? { executablePath: exe } : {}); break; } catch (e) {}
  }
  if (!browser) { server.close(); return null; }
  async function open(profileOverrides = {}, { time } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Kolkata" });
    const profile = { ...BASE_PROFILE, ...profileOverrides };
    await ctx.addInitScript(p => {
      if (!localStorage.getItem("vaara_profile")) localStorage.setItem("vaara_profile", JSON.stringify(p));
      if (!localStorage.getItem("vaara_trial_start")) localStorage.setItem("vaara_trial_start", new Date().toISOString());
    }, profile);
    const page = await ctx.newPage();
    page.__errors = [];
    page.on("pageerror", e => page.__errors.push(String(e)));
    if (time) await page.clock.install({ time: new Date(time) });
    await page.route("**/sw.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
    await page.goto(`http://localhost:${port}/`);
    await page.waitForTimeout(900);
    page.__ctx = ctx;
    return page;
  }
  async function close() { await browser.close(); server.close(); }
  return { open, close, BASE_PROFILE };
}
module.exports = { start, BASE_PROFILE };
