// Feedback from the class page: the form's message is saved in the class page stats with who sent it (class, child
// picked, short device tag), so it reaches Pawan even if WhatsApp is never opened. The words only show to the stats
// key holder; the plain-text counts and timeline (copied into a public GitHub issue every Sunday) never carry them.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const fakeStores = {};
function fakeGetStore({ name }) {
  const data = fakeStores[name] = fakeStores[name] || {};
  return {
    async get(key) { return data[key] !== undefined ? JSON.parse(JSON.stringify(data[key])) : null; },
    async setJSON(key, value) { data[key] = JSON.parse(JSON.stringify(value)); },
    async delete(key) { delete data[key]; },
  };
}
const orig = Module.prototype.require;
Module.prototype.require = function (id) { return id === "@netlify/blobs" ? { getStore: fakeGetStore } : orig.apply(this, arguments); };
const OWNER_KEY = "feedback-test-owner-key-0123456789";
process.env.ROTA_OWNER_KEY = OWNER_KEY;
const rota = require("../netlify/functions/meal-rota.js");
// left in place: _rate-limit.js asks for @netlify/blobs on each call, and the limit test needs the fake store
void orig;

let ipN = 0; const ip = () => ({ "x-nf-client-connection-ip": "10.9." + (++ipN >> 8 & 255) + "." + (ipN & 255) });
const post = (b, headers) => rota.handler({ httpMethod: "POST", headers: headers || ip(), body: JSON.stringify(b) });
const get = (q) => rota.handler({ httpMethod: "GET", headers: { "x-owner-key": OWNER_KEY }, queryStringParameters: q });
const json = r => JSON.parse(r.body);
const fb = (extra) => Object.assign({ action: "feedback", id: "kvhgc967", cls: "Brahmakamala", child: "Anagha", tag: "iPhone Safari #a1b2", device: "a1b2c3d4e5", dtype: "mobile" }, extra);

test("a feedback message is saved with its class, child and device tag, and read back newest first", async () => {
  const r = await post(fb({ message: "The meal on Tue looks wrong.\nCan you check?" }));
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(json(r).ok, true);
  await post(fb({ id: "4y97jjqg", cls: "Something else", child: "", tag: "Android Chrome #zz99", device: "zz99zz99", message: "Love the carpool" }));
  const list = json(await get({ stats: "1", feedback: "1", days: "7" })).feedback;
  const mine = list.filter(f => /Tue looks wrong|carpool/.test(f.message));
  assert.strictEqual(mine.length, 2);
  assert.strictEqual(mine[0].message, "Love the carpool", "newest first");
  assert.strictEqual(mine[0].cls, "Paarijatha", "the class comes from the class id, not from what the page says");
  assert.strictEqual(mine[0].child, "", "no child picked is kept as empty");
  assert.deepStrictEqual([mine[1].cls, mine[1].child, mine[1].tag], ["Brahmakamala", "Anagha", "iPhone Safari #a1b2"]);
  assert.strictEqual(mine[1].message, "The meal on Tue looks wrong.\nCan you check?", "line breaks are kept");
  // the normal stats response carries the feedback too, for the stats page
  const whole = json(await get({ stats: "1", days: "1" }));
  assert.ok(whole.feedback.some(f => f.message === "Love the carpool"));
  assert.ok(whole.days[0].actions.feedback >= 2 && whole.days[0].peopleWhoDid.feedback >= 2, "counted like any other action");
});

test("the feedback text lists each message with who sent it", async () => {
  await post(fb({ message: "Text list check" }));
  const t = (await get({ stats: "1", feedback: "1", days: "3", format: "text" })).body;
  assert.match(t, /^Feedback from the class pages, last 3 days \(India time\): \d+ messages?/);
  assert.match(t, /Brahmakamala, child: Anagha, iPhone Safari #a1b2\n  Text list check/);
  assert.ok(!/[–—]/.test(t), "no long dashes");
});

test("the words and the child never reach the plain-text counts or timeline (they go into a public GitHub issue)", async () => {
  await post(fb({ child: "Secretchild", message: "Private words here" }));
  const week = (await get({ stats: "1", days: "7", format: "text" })).body;
  const tl = (await get({ stats: "1", hours: "48", format: "text" })).body;
  assert.ok(!/Private words|Secretchild/.test(week + tl));
  assert.match(week, /phones? sent feedback from the form/, "the counts say feedback came in");
  assert.match(tl, /sent feedback from the form \(Brahmakamala\)/, "the timeline says which class");
});

test("feedback is owner or stats key only", async () => {
  const r = await rota.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { stats: "1", feedback: "1" } });
  assert.strictEqual(r.statusCode, 403);
  const k = rota._statsKey();
  const ok = await rota.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { stats: "1", feedback: "1", key: k } });
  assert.strictEqual(ok.statusCode, 200, "the read-only stats key can read it");
});

test("an empty message is refused, so the page never says Sent for nothing", async () => {
  for (const m of ["", " ", "\n\n", "a"]) {
    const r = await post(fb({ message: m }));
    assert.strictEqual(r.statusCode, 400, JSON.stringify(m)); assert.strictEqual(json(r).error, "empty");
  }
});

test("long messages, odd characters and a made-up tag are cleaned", async () => {
  const r = await post(fb({ message: "x".repeat(5000), child: "<b>Riya</b>", tag: "<script>alert(1)</script> 9886811216 #ab" }));
  assert.strictEqual(r.statusCode, 200);
  const f = json(await get({ stats: "1", feedback: "1", days: "1" })).feedback.find(e => e.message.startsWith("xxxx"));
  assert.strictEqual(f.message.length, 1000);
  assert.ok(!/[<>]/.test(f.child + f.tag), "no markup kept");
  assert.ok(f.tag.length <= 40);
});

test("a test from the owner phone is kept, marked as a test, and not counted", async () => {
  const before = json(await get({ stats: "1", days: "1" })).days[0].actions.feedback || 0;
  await post(fb({ message: "Owner check one" }), { "x-owner-key": OWNER_KEY });
  await post(fb({ message: "Owner check two", test: true }));
  const d = json(await get({ stats: "1", days: "1" }));
  assert.strictEqual(d.days[0].actions.feedback || 0, before, "not counted");
  const mine = d.feedback.filter(f => /^Owner check/.test(f.message));
  assert.strictEqual(mine.length, 2); assert.ok(mine.every(f => f.test === true));
});

test("one connection can send at most 10 feedback messages an hour", async () => {
  const h = { "x-nf-client-connection-ip": "10.77.77.77" };
  let last;
  for (let i = 0; i < 11; i++) last = await post(fb({ message: "Flood " + i }), h);
  assert.strictEqual(last.statusCode, 429);
});

// The page: the pill and "Write to Pawan" open the form; WhatsApp stays as the other way, and says it needs a Send.
const page = fs.readFileSync(path.join(__dirname, "..", "meal-rota.html"), "utf8");
test("the class page's feedback button opens the form and the WhatsApp link says it needs a Send", () => {
  assert.match(page, /<button type="button" class="fbfloat" id="fbFloat"[^>]*>Feedback<\/button>/, "the pill is a button, not a WhatsApp link");
  assert.match(page, /id="fbForm">Write to Pawan</);
  assert.match(page, /id="fbBtn"[^>]*>[^<]*opens WhatsApp, then you press Send/i);
  assert.match(page, /Your message only goes when you press Send there/);
  assert.match(page, /\["fbFloat", "fbForm"\]\.forEach\(function \(id\) \{ var b = \$\(id\); if \(b\) b\.onclick = function \(\) \{ openFeedback\(\); \}/);
  assert.match(page, /action: "feedback", message: msg/);
  // the WhatsApp text names the class, the child and the device tag
  assert.match(page, /"Hi Pawan, feedback on the " \+ fbClass\(\) \+ " class page\. " \+ who \+ "\. Phone: " \+ deviceTag\(\)/);
  // a failed save never shows Sent
  assert.match(page, /if \(!ok\) throw new Error\("not saved"\)/);
  assert.ok(!/[–—]/.test(page.slice(page.indexOf("function openFeedback"), page.indexOf("function showErr"))), "no long dashes in the new copy");
});
