// The 2027 family calendar maker, in a real browser: photos, dates, festivals and the PDF that comes out.
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

let server, port, browser, tmp;
test.before(async () => {
  let chromium;
  try { ({ chromium } = require("playwright")); } catch (e) { return; }
  server = http.createServer((req, res) => {
    const p = req.url.split("?")[0];
    const f = path.join(root, p === "/" ? "calendar-2027.html" : p);
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, r));
  port = server.address().port;
  for (const exe of [undefined, "/opt/pw-browsers/chromium"]) {
    try { browser = await chromium.launch(exe ? { executablePath: exe } : {}); break; } catch (e) {}
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cal27-"));
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function newPage(t) {
  if (!browser) { t.skip("no browser available"); return null; }
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await ctx.newPage();
  await page.route(/fonts\.(googleapis|gstatic)\.com|umami\.is/, r => r.abort());
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.errors = errors;
  await page.goto("http://localhost:" + port + "/calendar-2027.html");
  return page;
}

// Make real JPEG files in the browser itself, so the test needs no image tools.
async function makePhotos(page, specs) {
  const out = [];
  for (let i = 0; i < specs.length; i++) {
    const [w, h] = specs[i];
    const b64 = await page.evaluate(([w, h, i]) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const x = c.getContext("2d");
      const g = x.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, "hsl(" + (i * 30) + ",70%,55%)"); g.addColorStop(1, "hsl(" + (i * 30 + 60) + ",70%,35%)");
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.fillStyle = "#fff"; x.font = (h / 5) + "px sans-serif"; x.fillText("P" + (i + 1), w / 10, h / 2);
      return c.toDataURL("image/jpeg", 0.9).split(",")[1];
    }, [w, h, i]);
    const f = path.join(tmp, "p" + i + "-" + w + "x" + h + ".jpg");
    fs.writeFileSync(f, Buffer.from(b64, "base64"));
    out.push(f);
  }
  return out;
}

test("2027 dates: weekdays match the published holiday list", async (t) => {
  const page = await newPage(t); if (!page) return;
  const r = await page.evaluate(() => {
    const k = window.__cal27, name = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
    const find = n => k.FESTS.find(f => f.n.indexOf(n) === 0);
    const wd = n => { const f = find(n); return f.d + "/" + f.m + " " + name[k.dow(f.m, f.d)]; };
    return {
      jan1: name[k.dow(1, 1)], mar1: name[k.dow(3, 1)], feb: k.dim(2),
      republic: wd("Republic Day"), eid: wd("Eid-ul-Fitr"), goodFriday: wd("Good Friday"), ram: wd("Ram Navami"),
      independence: wd("Independence Day"), janmashtami: wd("Janmashtami"), ganesh: wd("Ganesh Chaturthi"),
      gandhi: wd("Gandhi Jayanti"), dussehra: wd("Dussehra"), diwali: wd("Diwali"), nanak: wd("Guru Nanak"), xmas: wd("Christmas"),
      pongal: wd("Pongal"), holi: wd("Holi"), ugadi: wd("Ugadi"),
    };
  });
  assert.equal(r.jan1, "Fri"); assert.equal(r.mar1, "Mon"); assert.equal(r.feb, 28);
  // Weekdays as printed in the DoPT 2027 list
  assert.equal(r.republic, "26/1 Tue"); assert.equal(r.eid, "10/3 Wed"); assert.equal(r.goodFriday, "26/3 Fri");
  assert.equal(r.ram, "15/4 Thu"); assert.equal(r.independence, "15/8 Sun"); assert.equal(r.janmashtami, "25/8 Wed");
  assert.equal(r.gandhi, "2/10 Sat"); assert.equal(r.dussehra, "9/10 Sat"); assert.equal(r.diwali, "29/10 Fri");
  assert.equal(r.nanak, "14/11 Sun"); assert.equal(r.xmas, "25/12 Sat");
  // From panchang sites
  assert.equal(r.ganesh, "4/9 Sat"); assert.equal(r.pongal, "15/1 Fri"); assert.equal(r.holi, "22/3 Mon"); assert.equal(r.ugadi, "7/4 Wed");
  assert.deepEqual(page.errors, []);
});

test("landing copy, then the whole flow ends in a 14 page A5 PDF", async (t) => {
  const page = await newPage(t); if (!page) return;
  assert.match(await page.locator("#h0").innerText(), /Why hang someone else's calendar when you can make your own\?/);
  assert.match(await page.locator("#s0").innerText(), /Good enough to be on a calendar\./);
  await page.click("#start");

  // photos: 12 big ones, one small one swapped into March
  const big = await makePhotos(page, Array.from({ length: 12 }, (_, i) => (i % 2 ? [3000, 4000] : [4000, 3000])));
  await page.fill("#cname", "The Rao family");
  await page.setInputFiles("#files", big);
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "12 of 12");
  assert.equal(await page.locator("#small").isHidden(), true);
  const tiny = await makePhotos(page, [[640, 480]]);
  await page.locator('[data-slot="2"]').click();
  await page.setInputFiles("#file1", tiny);
  await page.waitForSelector("#slots .w");
  assert.match(await page.locator("#small").innerText(), /1 photo is small \(Mar\)/);
  assert.match(await page.locator("#small").innerText(), /send them as a document/);
  // put a good one back
  await page.locator('[data-slot="2"]').click();
  await page.setInputFiles("#file1", big[2]);
  await page.waitForFunction(() => !document.querySelector("#slots .w"));

  // birthdays, including a day the month does not have
  await page.click("#to2");
  await page.click("#addB");
  await page.fill("#bn", "Aarav");
  await page.selectOption("#bd", "14"); await page.selectOption("#bm", "3");
  await page.click("#bsave");
  await page.click("#addB");
  await page.fill("#bn", "Meera");
  await page.selectOption("#bd", "31"); await page.selectOption("#bm", "2");
  await page.click("#bsave");
  assert.match(await page.locator("#bmsg").innerText(), /February 2027 has 28 days/);
  assert.equal(await page.locator("#births .row").count(), 1);
  await page.selectOption("#bd", "9"); await page.selectOption("#bm", "9");
  await page.selectOption("#bt", "Anniversary");
  await page.click("#bsave");
  assert.equal(await page.locator("#births .row").count(), 2);

  // festivals: big ones ticked, small ones not
  await page.click("#to3");
  const checked = async n => page.locator("label.ck", { hasText: n }).locator("input").isChecked();
  assert.equal(await checked("Diwali"), true);
  assert.equal(await checked("Holi"), true);
  assert.equal(await checked("Ram Navami"), false);
  await page.locator("label.ck", { hasText: "Ram Navami" }).click();
  assert.equal(await checked("Ram Navami"), true);
  await page.click("#addF");
  await page.fill("#fn", "Anagha school day");
  await page.selectOption("#fd", "5"); await page.selectOption("#fm", "11");
  await page.click("#fsave");
  assert.equal(await page.locator("label.ck", { hasText: "Anagha school day" }).count(), 1);

  // ready: preview draws, A5 PDF downloads with 14 pages
  await page.click("#to4");
  await page.waitForFunction(() => document.getElementById("pv").width === 840);
  assert.equal(await page.evaluate(() => document.getElementById("pv").width), 840);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#dl")]);
  assert.equal(dl.suggestedFilename(), "Vaara-calendar-2027-A5.pdf");
  const f = path.join(tmp, "a5.pdf");
  await dl.saveAs(f);
  const bytes = fs.readFileSync(f);
  assert.equal(bytes.slice(0, 5).toString(), "%PDF-");
  assert.match(bytes.slice(-8).toString(), /%%EOF/);
  try {
    const info = execFileSync("pdfinfo", [f]).toString();
    assert.match(info, /Pages:\s+14/);
    assert.match(info, /Page size:\s+595\.\d+ x 419\.\d+ pts/);
    execFileSync("pdftoppm", ["-r", "40", "-png", "-f", "1", "-l", "14", f, path.join(tmp, "a5")]);
    assert.ok(fs.readdirSync(tmp).filter(n => /^a5-\d+\.png$/.test(n)).length === 14, "all 14 pages rasterise");
  } catch (e) {
    if (e.code !== "ENOENT") throw e; // pdfinfo not installed: the header and trailer checks above still ran
  }
  assert.equal(await page.locator("#printbox").isVisible(), true);
  assert.deepEqual(page.errors, []);
});

test("A3 gives an A3 sized PDF and the pincode search link", async (t) => {
  const page = await newPage(t); if (!page) return;
  await page.click("#start");
  const photos = await makePhotos(page, [[4000, 3000], [3000, 4000]]);
  await page.setInputFiles("#files", photos);
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "2 of 12");
  await page.click("#to2"); await page.click("#to3"); await page.click("#to4");
  await page.click("#sz-a3");
  assert.equal(await page.locator("#sz-a3").getAttribute("aria-pressed"), "true");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#dl")]);
  assert.equal(dl.suggestedFilename(), "Vaara-calendar-2027-A3.pdf");
  const f = path.join(tmp, "a3.pdf");
  await dl.saveAs(f);
  try {
    const info = execFileSync("pdfinfo", [f]).toString();
    assert.match(info, /Pages:\s+14/);
    assert.match(info, /Page size:\s+841\.\d+ x 1190\.\d+ pts/);
  } catch (e) { if (e.code !== "ENOENT") throw e; }

  await page.fill("#pincode", "56");
  await page.click("#shop");
  assert.match(await page.locator("#pinmsg").innerText(), /6 digit/);
  await page.fill("#pincode", "560001");
  // no network in the test, so catch the address instead of opening it
  await page.evaluate(() => { window.__opened = null; window.open = (u) => { window.__opened = u; return null; }; });
  await page.click("#shop");
  const opened = await page.evaluate(() => window.__opened);
  assert.match(decodeURIComponent(opened), /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=print shop near 560001$/);
  assert.deepEqual(page.errors, []);
});
