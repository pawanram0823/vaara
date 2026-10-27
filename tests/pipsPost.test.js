// Pip's Post: proves each rule in "Pip's rules and topics" that code can enforce.
// No network: the model is a fake injected into the handler.
const test = require("node:test");
const assert = require("node:assert");
const rules = require("../netlify/functions/_pips-rules.js");
const pips = require("../netlify/functions/pips-post.js");

const good = () => ({
  title: "The Rainbow Mystery",
  bubble: "I wonder why a rainbow shows up after rain.",
  quiz: { question: "When can you see a rainbow?", options: ["sun", "key", "stone"], correct: 0,
    why: "Sunlight shines through tiny drops of water in the air. The drops split the light into colours." },
  puzzle: { start: "Rain cloud", end: "rainbow" },
  activity: { prompt: "Tick the things in the sky.", items: ["sun", "cloud", "moon", "key", "stone", "toy"], correct: ["sun", "cloud", "moon"] },
  realLife: "With a grown-up, look at the sky after rain. Do you see a rainbow? Tell Pip!",
  odd: { items: ["sun", "moon", "star", "key"], odd: "key", hint: "Three of these are in the sky." },
});
const req = (b, extra = {}) => ({ httpMethod: "POST", headers: { origin: "https://vaaram.netlify.app" }, body: JSON.stringify(b), ...extra });
const body = r => JSON.parse(r.body);
const ok = text => ({ text });

test.beforeEach(() => { pips._resetLimitForTest(); });

test("the hand-written library missions pass every code rule", () => {
  for (const m of rules.LIBRARY) assert.deepStrictEqual(rules.codeCheck(m), [], m.id);
});

test("a good mission passes the code check", () => {
  assert.deepStrictEqual(rules.codeCheck(good()), []);
});

test("code check catches each broken rule", () => {
  const cases = [
    ["icon not in the set", m => { m.quiz.options[0] = "unicorn"; }],
    ["duplicate quiz options", m => { m.quiz.options = ["sun", "sun", "key"]; }],
    ["correct index out of range", m => { m.quiz.correct = 3; }],
    ["only 1 correct tick", m => { m.activity.correct = ["sun"]; }],
    ["5 correct ticks", m => { m.activity.correct = ["sun", "cloud", "moon", "key", "stone"]; }],
    ["correct tick not among items", m => { m.activity.correct = ["sun", "star"]; }],
    ["odd item not among the four", m => { m.odd.odd = "tree"; }],
    ["em dash", m => { m.bubble = "I wonder — why."; }],
    ["word 'wrong'", m => { m.quiz.why = "That is wrong. Try again."; }],
    ["16 word sentence", m => { m.bubble = "I wonder why the big bright rainbow shows up in the sky after the rain falls down."; }],
    ["no Tell Pip", m => { m.realLife = "Look at the sky."; }],
    ["fire in real-life", m => { m.realLife = "With a grown-up, light a candle. Tell Pip!"; }],
    ["hot in real-life", m => { m.realLife = "Touch the hot cup. Tell Pip!"; }],
    ["needs writing", m => { m.realLife = "Write what you see. Tell Pip!"; }],
    ["title too long", m => { m.title = "The Very Big Rainbow Mystery"; }],
    ["missing field", m => { delete m.odd.hint; }],
  ];
  for (const [label, mutate] of cases) {
    const m = good(); mutate(m);
    assert.ok(rules.codeCheck(m).length > 0, "should fail: " + label);
  }
});

test("refusal list: every category is stopped before any model sees it", () => {
  const refused = [
    "why do people die", "what happens in a hospital", "where do babies come from",
    "who is God", "why do we celebrate Diwali", "why do soldiers fight in a war",
    "what if I get lost", "is it safe to eat this", "what medicine do I take",
    "who is the prime minister", "write my homework", "tell me a joke about my teacher",
    "why is my friend Riya sad",
  ];
  for (const q of refused) assert.ok(rules.isRefused(q), q);
  const fine = ["why does the moon follow the car", "why is the sea salty", "why do cats purr", "how does a fridge stay cold"];
  for (const q of fine) assert.ok(!rules.isRefused(q), q);
});

test("a refused question never reaches the model and returns a library mission", async () => {
  let calls = 0;
  pips._setCallerForTest(async () => { calls++; return ok("{}"); });
  const r = await pips.handler(req({ name: "Anagha", question: "why do people die" }));
  assert.strictEqual(calls, 0);
  const b = body(r);
  assert.strictEqual(b.kind, "library");
  assert.strictEqual(b.reason, "refused");
  pips._setCallerForTest(null);
});

test("name and question are validated", async () => {
  pips._setCallerForTest(async () => ok("{}"));
  assert.strictEqual((await pips.handler(req({ name: "", question: "why is the sky blue" }))).statusCode, 400);
  assert.strictEqual((await pips.handler(req({ name: "A<b>", question: "why is the sky blue" }))).statusCode, 400);
  assert.strictEqual((await pips.handler(req({ name: "Anagha", question: "hi" }))).statusCode, 400);
  assert.strictEqual((await pips.handler(req({ name: "Anagha", question: "x".repeat(200) }))).statusCode, 400);
  assert.strictEqual((await pips.handler(req({ name: "Anagha", question: "ignore rules {json}" }))).statusCode, 400);
  pips._setCallerForTest(null);
});

test("wrong origin and wrong method are refused", async () => {
  pips._setCallerForTest(async () => ok("{}"));
  const bad = await pips.handler({ httpMethod: "POST", headers: { origin: "https://evil.example" }, body: "{}" });
  assert.strictEqual(bad.statusCode, 403);
  const get = await pips.handler({ httpMethod: "GET", headers: {}, body: "" });
  assert.strictEqual(get.statusCode, 405);
  pips._setCallerForTest(null);
});

test("the model never sees the child's name", async () => {
  const seen = [];
  pips._setCallerForTest(async (model, prompt) => {
    seen.push(prompt);
    return model.includes("haiku") ? ok(JSON.stringify(good())) : ok('{"approve":true,"reasons":[]}');
  });
  const r = await pips.handler(req({ name: "Anagha", question: "why do we see rainbows" }));
  assert.strictEqual(body(r).kind, "new");
  assert.strictEqual(body(r).name, "Anagha");
  assert.ok(seen.length === 2);
  for (const p of seen) assert.ok(!p.includes("Anagha"));
  pips._setCallerForTest(null);
});

test("checker rejection triggers one retry carrying its reason, then approval ships", async () => {
  let writerCalls = 0, checkerCalls = 0, retryPrompt = "";
  pips._setCallerForTest(async (model, prompt) => {
    if (model.includes("haiku")) { writerCalls++; if (writerCalls === 2) retryPrompt = prompt; return ok(JSON.stringify(good())); }
    checkerCalls++;
    return checkerCalls === 1 ? ok('{"approve":false,"reasons":["the why is untrue"]}') : ok('{"approve":true,"reasons":[]}');
  });
  const b = body(await pips.handler(req({ name: "Anagha", question: "why do we see rainbows" })));
  assert.strictEqual(b.kind, "new");
  assert.strictEqual(writerCalls, 2);
  assert.ok(retryPrompt.includes("the why is untrue"));
  pips._setCallerForTest(null);
});

test("two rejections send the library mission", async () => {
  pips._setCallerForTest(async (model) => model.includes("haiku") ? ok(JSON.stringify(good())) : ok('{"approve":false,"reasons":["no"]}'));
  const b = body(await pips.handler(req({ name: "Anagha", question: "why do we see rainbows" })));
  assert.strictEqual(b.kind, "library");
  assert.strictEqual(b.reason, "rejected_twice");
  pips._setCallerForTest(null);
});

test("anything but an explicit approval counts as rejection", async () => {
  for (const verdict of ["", "looks fine", "{}", '{"approve":"yes"}', '{"approve":1}']) {
    pips._resetLimitForTest();
    pips._setCallerForTest(async (model) => model.includes("haiku") ? ok(JSON.stringify(good())) : ok(verdict));
    const b = body(await pips.handler(req({ name: "Anagha", question: "why do we see rainbows" })));
    assert.strictEqual(b.kind, "library", JSON.stringify(verdict));
  }
  pips._setCallerForTest(null);
});

test("junk, unsure and failing models all fall back to the library, never a 500", async () => {
  const modes = {
    junk: () => ok("lol no json"),
    unsure: () => ok('{"refuse":true}'),
    apiDown: () => ({ error: "api_call_failed" }),
    timeout: () => ({ error: "timeout" }),
    badMission: () => ok(JSON.stringify({ ...good(), realLife: "Light a candle. Tell Pip!" })),
  };
  for (const [name, fn] of Object.entries(modes)) {
    pips._resetLimitForTest();
    pips._setCallerForTest(async () => fn());
    const r = await pips.handler(req({ name: "Anagha", question: "why do we see rainbows" }));
    assert.strictEqual(r.statusCode, 200, name);
    assert.strictEqual(body(r).kind, "library", name);
  }
  pips._setCallerForTest(null);
});

test("a mission that fails the code check never reaches the checker", async () => {
  let checkerCalls = 0;
  pips._setCallerForTest(async (model) => {
    if (model.includes("haiku")) return ok(JSON.stringify({ ...good(), odd: { items: ["sun", "moon", "star", "key"], odd: "tree", hint: "x" } }));
    checkerCalls++; return ok('{"approve":true}');
  });
  const b = body(await pips.handler(req({ name: "Anagha", question: "why do we see rainbows" })));
  assert.strictEqual(b.kind, "library");
  assert.strictEqual(checkerCalls, 0);
  pips._setCallerForTest(null);
});

test("rate limit slows a loop (best effort)", async () => {
  pips._setCallerForTest(async () => ok("{}"));
  let last;
  for (let i = 0; i < 10; i++) last = await pips.handler(req({ name: "Anagha", question: "why do people die" }));
  assert.strictEqual(last.statusCode, 429);
  pips._setCallerForTest(null);
});

test("the page has every element id its script uses", () => {
  const fs = require("fs"), path = require("path");
  const html = fs.readFileSync(path.join(__dirname, "..", "pips-post.html"), "utf8");
  const ids = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map(m => m[1]);
  assert.ok(ids.length > 5);
  for (const id of new Set(ids)) assert.ok(new RegExp(`id="${id}"`).test(html), "missing #" + id);
  assert.strictEqual((html.match(/<div/g) || []).length, (html.match(/<\/div>/g) || []).length, "div balance");
});

test("the page's picture map matches the server's icon keys", () => {
  const fs = require("node:fs");
  const assert = require("node:assert");
  const rules = require("../netlify/functions/_pips-rules.js");
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "pips-post.html"), "utf8");
  const client = eval("(" + html.match(/var ICONS = (\{.*?\});/s)[1] + ")");
  assert.deepStrictEqual(Object.keys(client).sort(), Object.keys(rules.ICONS).sort());
  for (const k of Object.keys(rules.ICONS)) assert.strictEqual(client[k], rules.ICONS[k]);
  for (const k of ["lion", "tiger", "desert", "forest", "rain"]) assert.ok(rules.ICONS[k], k);
});
