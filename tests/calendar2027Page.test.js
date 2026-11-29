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
async function makePhotos(page, specs, offset = 0) {
  const out = [];
  for (let i = 0; i < specs.length; i++) {
    const [w, h] = specs[i];
    const b64 = await page.evaluate(([w, h, i]) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const x = c.getContext("2d");
      const g = x.createLinearGradient(0, 0, w, h);
      const hu = i * 30 + (i >= 100 ? 15 : 0); g.addColorStop(0, "hsl(" + hu + ",70%,55%)"); g.addColorStop(1, "hsl(" + (hu + 60) + ",70%,35%)");
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.fillStyle = "#fff"; x.font = (h / 5) + "px sans-serif"; x.fillText("P" + (i + 1), w / 10, h / 2);
      return c.toDataURL("image/jpeg", 0.9).split(",")[1];
    }, [w, h, i + offset]);
    const f = path.join(tmp, "p" + i + "-" + w + "x" + h + ".jpg");
    fs.writeFileSync(f, Buffer.from(b64, "base64"));
    out.push(f);
  }
  return out;
}

test("2027 dates: the four national days fall on the weekdays in the published holiday list", async (t) => {
  const page = await newPage(t); if (!page) return;
  const r = await page.evaluate(() => {
    const k = window.__cal27, name = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
    return {
      jan1: name[k.dow(1, 1)], mar1: name[k.dow(3, 1)], feb: k.dim(2),
      days: k.FESTS.map(f => f.n + " " + f.d + "/" + f.m + " " + name[k.dow(f.m, f.d)]),
    };
  });
  assert.equal(r.jan1, "Fri"); assert.equal(r.mar1, "Mon"); assert.equal(r.feb, 28);
  assert.deepEqual(r.days, ["Republic Day 26/1 Tue", "Independence Day 15/8 Sun", "Gandhi Jayanti 2/10 Sat", "Christmas 25/12 Sat"]);
  assert.deepEqual(page.errors, []);
});

test("landing copy, then the whole flow ends in a 13 page A5 PDF", async (t) => {
  const page = await newPage(t); if (!page) return;
  assert.match(await page.locator("#h0").innerText(), /Why hang someone else's calendar when you can make your own\?/);
  assert.match(await page.locator("#s0").innerText(), /Good enough to be on a calendar\./);
  assert.doesNotMatch(await page.locator("#s0").innerText(), /festival/i);
  await page.click("#start");

  // photos: 12 big ones, one small one swapped into March
  const big = await makePhotos(page, Array.from({ length: 12 }, (_, i) => (i % 2 ? [3000, 4000] : [4000, 3000])));
  await page.fill("#cname", "The Rao family");
  await page.setInputFiles("#files", big);
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "12 of 12");
  assert.equal(await page.locator("#small").isHidden(), true);
  const tiny = await makePhotos(page, [[640, 480]], 100);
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

  // a date that is neither birthday nor anniversary
  await page.click("#addB");
  await page.fill("#bn", "School annual day");
  await page.selectOption("#bt", "Other");
  await page.selectOption("#bd", "5"); await page.selectOption("#bm", "11");
  await page.click("#bsave");
  assert.equal(await page.locator("#births .row").count(), 3);
  assert.match(await page.locator("#s2").innerText(), /Festivals change by region, so they are not included/);
  await page.click("#to3");

  // ready: preview draws, A5 PDF downloads with 13 pages
  await page.waitForFunction(() => document.getElementById("pv").width === 840);
  assert.equal(await page.evaluate(() => document.getElementById("pv").width), 840);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#dl")]);
  assert.equal(dl.suggestedFilename(), "Vaara-calendar-2027-A5-print.pdf");
  const f = path.join(tmp, "a5.pdf");
  await dl.saveAs(f);
  const bytes = fs.readFileSync(f);
  assert.equal(bytes.slice(0, 5).toString(), "%PDF-");
  assert.match(bytes.slice(-8).toString(), /%%EOF/);
  try {
    const info = execFileSync("pdfinfo", [f]).toString();
    assert.match(info, /Pages:\s+13/);
    assert.match(info, /Page size:\s+595\.\d+ x 419\.\d+ pts/);
    execFileSync("pdftoppm", ["-r", "40", "-png", "-f", "1", "-l", "13", f, path.join(tmp, "a5")]);
    assert.ok(fs.readdirSync(tmp).filter(n => /^a5-\d+\.png$/.test(n)).length === 13, "all 13 pages rasterise");
  } catch (e) {
    if (e.code !== "ENOENT") throw e; // pdfinfo not installed: the header and trailer checks above still ran
  }
  assert.equal(await page.locator("#printbox").isVisible(), true);
  // the 99 includes the digital PDF too
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.click("#alsoD")]);
  assert.equal(dl2.suggestedFilename(), "Vaara-calendar-2027-digital.pdf");
  assert.deepEqual(page.errors, []);
});

test("A3 gives an A3 sized PDF and the pincode search link", async (t) => {
  const page = await newPage(t); if (!page) return;
  await page.click("#start");
  const photos = await makePhotos(page, [[4000, 3000], [3000, 4000]]);
  await page.setInputFiles("#files", photos);
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "2 of 12");
  await page.click("#to2"); await page.click("#to3");
  await page.click("#sz-a3");
  assert.equal(await page.locator("#sz-a3").getAttribute("aria-pressed"), "true");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#dl")]);
  assert.equal(dl.suggestedFilename(), "Vaara-calendar-2027-A3-print.pdf");
  const f = path.join(tmp, "a3.pdf");
  await dl.saveAs(f);
  try {
    const info = execFileSync("pdfinfo", [f]).toString();
    assert.match(info, /Pages:\s+13/);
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

test("49 for the digital PDF, 99 for the print version at exact size", async (t) => {
  const page = await newPage(t); if (!page) return;
  await page.click("#start");
  const photos = await makePhotos(page, [[4000, 3000]]);
  await page.setInputFiles("#files", photos);
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "1 of 12");
  await page.click("#to2"); await page.click("#to3");
  assert.match(await page.locator("#dlD").innerText(), /Digital version[\s\S]*\u20B949/);
  assert.match(await page.locator("#dl").innerText(), /Print version \+ digital PDF[\s\S]*\u20B999/);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#dlD")]);
  assert.equal(dl.suggestedFilename(), "Vaara-calendar-2027-digital.pdf");
  const f = path.join(tmp, "digital.pdf");
  await dl.saveAs(f);
  assert.equal(await page.locator("#printbox").isHidden(), true, "the print help only shows after the print version");
  try {
    const info = execFileSync("pdfinfo", [f]).toString();
    assert.match(info, /Pages:\s+13/);
    assert.match(info, /Page size:\s+595\.\d+ x 419\.\d+ pts/);
  } catch (e) { if (e.code !== "ENOENT") throw e; }
  assert.deepEqual(page.errors, []);
});

test("the phone calendar file: yearly all-day events with a reminder, text escaped", async (t) => {
  const page = await newPage(t); if (!page) return;
  await page.click("#start");
  const photos = await makePhotos(page, [[4000, 3000]]);
  await page.setInputFiles("#files", photos);
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "1 of 12");
  await page.click("#to2");
  await page.click("#to3");
  // no dates added: the button must stay hidden after the print download
  await Promise.all([page.waitForEvent("download"), page.click("#dl")]);
  await page.waitForSelector("#printbox", { state: "visible" });
  assert.equal(await page.locator("#alsoCal").isHidden(), true);

  await page.click("#s4 [data-back]");
  await page.click("#addB");
  await page.fill("#bn", "Rao, Meera; & co");
  await page.selectOption("#bd", "14"); await page.selectOption("#bm", "3");
  await page.click("#bsave");
  await page.click("#addB");
  await page.fill("#bn", "Mom and Dad");
  await page.selectOption("#bt", "Anniversary");
  await page.selectOption("#bd", "21"); await page.selectOption("#bm", "11");
  await page.click("#bsave");
  await page.click("#to3");
  await Promise.all([page.waitForEvent("download"), page.click("#dl")]);
  await page.waitForSelector("#alsoCal", { state: "visible" });
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#alsoCal")]);
  assert.equal(dl.suggestedFilename(), "Vaara-dates-2027.ics");
  const f = path.join(tmp, "dates.ics");
  await dl.saveAs(f);
  const ics = fs.readFileSync(f, "utf8");
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"), "CRLF line endings");
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.equal((ics.match(/END:VEVENT/g) || []).length, 2);
  assert.equal((ics.match(/RRULE:FREQ=YEARLY/g) || []).length, 2);
  assert.match(ics, /DTSTART;VALUE=DATE:20270314\r\nDTEND;VALUE=DATE:20270315/);
  assert.match(ics, /DTSTART;VALUE=DATE:20271121\r\nDTEND;VALUE=DATE:20271122/);
  assert.match(ics, /SUMMARY:Rao\\, Meera\\; & co's birthday/);
  assert.match(ics, /SUMMARY:Mom and Dad's anniversary/);
  assert.match(ics, /TRIGGER:-PT15H/);
  assert.deepEqual(page.errors, []);
});

test("people can add their own festivals or an office holiday list; those do not repeat yearly", async (t) => {
  const page = await newPage(t); if (!page) return;
  await page.click("#start");
  await page.click("#to2");
  assert.match(await page.locator("#s2").innerText(), /have a holiday list from your office\? Add them here/);
  await page.click("#addB");
  await page.fill("#bn", "Diwali");
  await page.selectOption("#bt", "Festival");
  await page.selectOption("#bd", "29"); await page.selectOption("#bm", "10");
  await page.click("#bsave");
  assert.match(await page.locator("#births .row").first().innerText(), /Diwali[\s\S]*Festival or holiday[\s\S]*29 Oct/);
  await page.click("#addB");
  await page.fill("#bn", "Aarav");
  await page.selectOption("#bd", "14"); await page.selectOption("#bm", "3");
  await page.click("#bsave");
  const r = await page.evaluate(() => {
    const k = window.__cal27;
    return { ics: k.buildIcs(k.S.births) };
  });
  assert.equal((r.ics.match(/RRULE:FREQ=YEARLY/g) || []).length, 1, "only the birthday repeats");
  assert.match(r.ics, /SUMMARY:Diwali\r\n/);
  assert.match(r.ics, /SUMMARY:Aarav's birthday\r\n/);
  assert.deepEqual(page.errors, []);
});

test("pasting an office holiday list: many layouts understood, bad lines named, nothing guessed", async (t) => {
  const page = await newPage(t); if (!page) return;
  const text = [
    "26 Jan Republic Day",
    "Tuesday, 26 January 2027 - Republic Day Parade",     // weekday and year, extra words kept
    "Wed 10 Mar Eid-ul-Fitr",
    "Mar 22, 2027 Holi",
    "15/08/2027 Independence Day",
    "02-10-27 Gandhi Jayanti",
    "Diwali, 29 Oct 2027",
    "Christmas - Dec 25",
    "Ganesh Chaturthi 4/9",
    "• 14 Apr (Wed) Vishu",
    "26 Jan 2026 Last year's one",                          // wrong year
    "31 Feb Impossible day",                                // no such date
    "just some words",                                      // nothing to read
    "",
    "5 Nov"                                                 // date with no name
  ].join("\n");
  const r = await page.evaluate(t => window.__cal27.parseHolidays(t), text);
  const key = x => x.n + "|" + x.d + "/" + x.m;
  assert.deepEqual(r.ok.map(key), [
    "Republic Day|26/1", "Republic Day Parade|26/1", "Eid-ul-Fitr|10/3", "Holi|22/3", "Independence Day|15/8",
    "Gandhi Jayanti|2/10", "Diwali|29/10", "Christmas|25/12", "Ganesh Chaturthi|4/9", "Vishu|14/4",
  ]);
  assert.deepEqual(r.bad.map(x => x.line), ["26 Jan 2026 Last year's one", "31 Feb Impossible day", "just some words", "5 Nov"]);
  assert.deepEqual(r.bad.map(x => x.why), ["not 2027", "no such date in 2027", "no date and name found", "no date and name found"]);

  // and through the screen
  await page.click("#start"); await page.click("#to2");
  await page.click("#pasteB");
  await page.fill("#ptext", "26 Jan Republic Day\n29 Oct Diwali\nnonsense line");
  await page.click("#pcheck");
  assert.equal(await page.locator("#pres .ok").count(), 2);
  assert.match(await page.locator("#pres .bad").innerText(), /Could not read: nonsense line/);
  assert.equal((await page.locator("#padd").innerText()).trim(), "Add 2 dates");
  await page.click("#padd");
  assert.equal(await page.locator("#births .row").count(), 2);
  // pasting the same list again adds nothing twice
  await page.click("#pasteB");
  await page.fill("#ptext", "26 Jan Republic Day");
  await page.click("#pcheck"); await page.click("#padd");
  assert.equal(await page.locator("#births .row").count(), 2);
  assert.deepEqual(page.errors, []);
});

test("photo step: live preview, same photo is caught, bad files are named", async (t) => {
  const page = await newPage(t); if (!page) return;
  await page.click("#start");
  const photos = await makePhotos(page, [[4000, 3000], [3000, 4000], [4000, 3000]]);
  // preview starts on January with no photo
  assert.match(await page.locator("#pvs").innerText(), /No photo yet/);
  await page.setInputFiles("#files", [photos[0], photos[1]]);
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "2 of 12");
  assert.match(await page.locator("#pmsg").innerText(), /Added 2 photos\. 10 months to go\./);
  // the preview canvas now shows the first photo on the January page
  assert.equal(await page.locator("#pvt").innerText(), "January 2027");
  assert.match(await page.locator("#pvs").innerText(), /Sharp enough to print/);
  assert.match(await page.locator("#pvs").innerText(), /cropped/);   // a landscape photo in the A5 portrait panel
  const px = await page.evaluate(() => { const c = document.getElementById("pv1"); const d = c.getContext("2d").getImageData(30, 30, 1, 1).data; return [c.width, c.height, d[0], d[1], d[2]]; });
  assert.equal(px[0], 630); assert.equal(px[1], 444);
  assert.ok(!(px[2] === 255 && px[3] === 255 && px[4] === 255), "photo is drawn on the page");
  // tapping a month shows that month
  await page.locator('[data-slot="1"]').click();
  assert.equal(await page.locator("#pvt").innerText(), "February 2027");
  await page.locator('[data-slot="5"]').click();
  assert.match(await page.locator("#pvs").innerText(), /No photo yet/);
  assert.equal(await page.locator("#pvchg").innerText(), "Add photo for June");

  // the same photo again is left out and the person is told which month has it
  await page.setInputFiles("#files", [photos[0]]);
  await page.waitForSelector("#pmsg .dup");
  assert.match(await page.locator("#pmsg").innerText(), /is the same photo as January\. Left out\./);
  assert.equal(await page.locator("#cnt").innerText(), "2 of 12");
  // ...unless they want it twice
  await page.locator("#pmsg .mlink").click();
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "3 of 12");
  assert.match(await page.locator("#pmsg").innerText(), /Added again for March/);

  // a file that is not a photo is named
  const bad = path.join(tmp, "broken.jpg"); fs.writeFileSync(bad, "not really a photo");
  await page.setInputFiles("#files", [bad]);
  await page.waitForSelector("#pmsg .bad");
  assert.match(await page.locator("#pmsg").innerText(), /broken\.jpg could not be opened/);

  // remove the selected month's photo
  await page.locator('[data-slot="0"]').click();
  await page.click("#pvdel");
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "2 of 12");
  assert.deepEqual(page.errors, []);
});

test("photo step: drag a photo to choose the crop, move it to another month", async (t) => {
  const page = await newPage(t); if (!page) return;
  await page.click("#start");
  const photos = await makePhotos(page, [[4000, 3000], [3000, 4000]]);
  await page.setInputFiles("#files", photos);
  await page.waitForFunction(() => document.getElementById("cnt").textContent === "2 of 12");
  // Jan is a landscape photo in a portrait panel: dragging sideways changes what shows
  assert.equal(await page.evaluate(() => window.__cal27.S.photos[0].fx), 0.5);
  await page.click("#pvmove");
  assert.equal(await page.locator("#pvmove").innerText(), "Done");
  const box = await page.locator("#pv1").boundingBox();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5, { steps: 5 });
  await page.mouse.up();
  const fx = await page.evaluate(() => window.__cal27.S.photos[0].fx);
  assert.ok(fx < 0.5, "dragging right shows more of the left side, got " + fx);
  await page.click("#pvmove");
  // move January's photo one month later: it swaps with February's
  const before = await page.evaluate(() => [window.__cal27.S.photos[0].name, window.__cal27.S.photos[1].name]);
  await page.click("#pvnext");
  const after = await page.evaluate(() => [window.__cal27.S.photos[0].name, window.__cal27.S.photos[1].name]);
  assert.deepEqual(after, [before[1], before[0]]);
  assert.equal(await page.locator("#pvt").innerText(), "February 2027");
  assert.equal(await page.locator("#pvnext").isHidden(), false);
  assert.equal(await page.locator("#pvprev").isHidden(), false);
  assert.deepEqual(page.errors, []);
});
