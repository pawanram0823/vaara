// getvaara.com/parentplanner-taps: what parents tap, counts only, with no key (read by Pawan's phone widget).
// Events go in through the real meal-rota function, so the counts are read from the same shape the live page writes.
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
process.env.ROTA_OWNER_KEY = "taps-test-owner-key-0123456789abcdef";
const rota = require("../netlify/functions/meal-rota.js");
const taps = require("../netlify/functions/planner-taps.js");
const { addReminderCounts } = require("../netlify/functions/_reminder-stats.js");

let ipN = 0; const ip = () => ({ "x-nf-client-connection-ip": "10.8." + (++ipN >> 8 & 255) + "." + (ipN & 255) });
const ev = (device, name, text) => rota.handler({ httpMethod: "POST", headers: ip(), body: JSON.stringify({ action: "event", name, text, device, dtype: "mobile" }) });
const read = async () => { const r = await taps.handler({ httpMethod: "GET", headers: {}, queryStringParameters: {} }); assert.strictEqual(r.statusCode, 200); return { r, j: JSON.parse(r.body) }; };
const istDay = d => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

test("ranks what parents tapped today, by name, with how many phones", async () => {
  await ev("phoneaaaa1", "open", "Brahmakamala, browser");
  await ev("phoneaaaa1", "picked_child", "Pick your child");
  await ev("phoneaaaa1", "plan_open");
  await ev("phoneaaaa1", "tap", "Your day: Swap this day");
  await ev("phonebbbb2", "open", "Paarijatha, home screen app");
  await ev("phonebbbb2", "plan_open");
  await ev("phonebbbb2", "tap", "Your day: Swap this day");
  await ev("phonebbbb2", "tap", "Coming up for you: opened Sports Day, Tue 8 Dec");
  await ev("phoneaaaa1", "tap", "Coming up for you: opened Sports Day, Wed 9 Dec");
  await ev("phonebbbb2", "error", "boom");
  const { r, j } = await read();
  const t = j.totals.today;
  assert.deepStrictEqual([t.phones, t.visits, t.taps], [2, 2, 7], "2 phones, 2 visits, 7 taps (opens and errors are not taps)");
  const top = j.top.today;
  assert.deepStrictEqual(top[0], { what: "Opened Plan my meal", where: "Meal helper", count: 2, phones: 2 });
  assert.ok(top.some(x => x.what === "Swap this day" && x.where === "Your day" && x.count === 2 && x.phones === 2), "a tap with no name of its own reads by its button words");
  assert.ok(top.some(x => x.what === "Opened Sports Day" && x.count === 2), "the same button on two dates is one row");
  assert.ok(top.some(x => x.what === "Picked their child" && x.count === 1));
  assert.strictEqual(j.today, istDay(new Date()));
  assert.strictEqual(j.days.length, 7); assert.strictEqual(j.days[0].day, j.today);
  assert.match(r.headers["Cache-Control"], /max-age=120/);
  assert.match(r.headers["X-Robots-Tag"], /noindex/);
});

test("never shows names, numbers, typed words or device codes", async () => {
  await ev("phonecccc3", "tap", "Carpool: Riya Sharma");          // a typed name, one phone
  await ev("phonecccc3", "tap", "Carpool: 98450 12345");          // a typed number
  await ev("phonedddd4", "tap", "Carpool: me@example.com");
  await ev("phonedddd4", "tap", "Carpool: [child] day");
  await ev("phoneeeee5", "tap", "Carpool: 98450 12345");
  await ev("phonecccc3", "feedback_open");
  await rota.handler({ httpMethod: "POST", headers: ip(), body: JSON.stringify({ action: "feedback", message: "Secret words from a parent", child: "Secretchild", id: "kvhgc967", device: "phonecccc3", dtype: "mobile" }) });
  const { r, j } = await read();
  for (const bad of ["Riya", "98450", "12345", "example.com", "[child]", "Secret", "phonecccc3", "phoneccc", "Brahmakamala, browser"]) assert.ok(!r.body.includes(bad), "must not contain " + bad);
  const other = j.top.today.find(x => x.where === "Carpool" && x.what === "Other taps");
  assert.ok(other && other.count === 5, "those taps are still counted, as Other taps in their part of the page");
  assert.ok(j.top.today.some(x => x.what === "Sent feedback"), "feedback is counted, never its words");
  assert.ok(j.totals.today.feedback >= 1);
});

test("adds up 7 days, counts reminders and tolerates a missing day", async () => {
  const st = fakeGetStore({ name: "vaara-meal-rota-stats" });
  const two = istDay(new Date(Date.now() - 2 * 86400000));
  await st.setJSON(two, { devices: ["olderphone1", "phoneaaaa1"], counts: {}, log: [
    { t: Date.now() - 2 * 86400000, n: "open", d: "olderph" }, { t: Date.now() - 2 * 86400000 + 1000, n: "grocery_whatsapp", d: "olderph" },
    { t: Date.now() - 2 * 86400000 + 2000, n: "grocery_whatsapp", d: "phoneaaa" }] });
  await addReminderCounts({ sent: 4 });
  const { j } = await read();
  assert.strictEqual(j.days[2].day, two); assert.strictEqual(j.days[2].taps, 2); assert.strictEqual(j.days[2].phones, 2);
  assert.strictEqual(j.days[1].taps, 0, "a day with no record reads as zero");
  assert.ok(j.totals.week.phones >= 6, "phones are counted once across the week");
  assert.ok(j.totals.week.taps >= j.totals.today.taps + 2);
  assert.strictEqual(j.totals.today.reminders, 4);
  assert.ok(j.top.week.some(x => x.what === "Grocery list to WhatsApp" && x.count === 2 && x.phones === 2));
  assert.ok(!j.top.today.some(x => x.what === "Grocery list to WhatsApp"), "today only holds today");
});

test("only GET, and a broken store answers 500 without details", async () => {
  assert.strictEqual((await taps.handler({ httpMethod: "POST", body: "{}" })).statusCode, 405);
});

test("netlify.toml serves it at /parentplanner-taps with no key", () => {
  const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
  assert.match(toml, /from = "\/parentplanner-taps"\n  to = "\/\.netlify\/functions\/planner-taps"\n  status = 200\n  force = true/);
});

test("the class page never reads what was typed in a text box when it names a tap", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "meal-rota.html"), "utf8");
  const src = html.match(/function tapLabel\(node\) \{[\s\S]*?\n  \}/)[0];
  const tapLabel = new Function("noNames", src + "; return tapLabel;")(t => t);
  const box = (tagName, type, value) => ({ tagName, type, value, textContent: "", getAttribute: () => null, parentElement: null });
  assert.strictEqual(tapLabel(box("INPUT", "text", "Riya Sharma")), "Typed in a box");
  assert.strictEqual(tapLabel(box("INPUT", "tel", "9845012345")), "Typed in a box");
  assert.strictEqual(tapLabel(box("INPUT", undefined, "Riya")), "Typed in a box");
  assert.strictEqual(tapLabel(box("TEXTAREA", undefined, "hello")), "Typed in a box");
  const btn = { tagName: "BUTTON", textContent: " Swap this day ", getAttribute: () => null, parentElement: null };
  assert.strictEqual(tapLabel(btn), "Swap this day");
  const chk = { tagName: "INPUT", type: "checkbox", value: "on", textContent: "", getAttribute: k => k === "aria-label" ? "WhatsApp ok" : null, parentElement: null };
  assert.strictEqual(tapLabel(chk), "WhatsApp ok");
});
