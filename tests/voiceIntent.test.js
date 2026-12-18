"use strict";
const test = require("node:test");
const assert = require("node:assert");
const I = require("../js/parent-voice-intents.js");
const V = require("../js/parent-voice-core.js");
const seed = require("../netlify/functions/_school-events-seed.js");
const fn = require("../netlify/functions/voice-intent.js");

const ctx = { today: "2026-12-18", mine: ["Anagha"], events: seed.events, days: [{ date: "2027-01-12", child: "Anagha", meals: 20, groceries: "rice" }], standups: [], proposals: [] };
const ev = (body, extra) => ({ httpMethod: "POST", headers: Object.assign({ origin: "https://getvaara.com" }, extra || {}), body: JSON.stringify(body) });
function withFetch(textOrFn, run) {
  const real = global.fetch;
  global.fetch = async (url, opt) => ({ ok: true, status: 200, json: async () => ({ content: [{ text: typeof textOrFn === "function" ? textOrFn(JSON.parse(opt.body)) : textOrFn }] }) });
  return Promise.resolve(run()).finally(() => { global.fetch = real; });
}

test("every known question type gets a real answer from the engine, never 'I don't have that'", () => {
  for (const [id] of I.INTENTS) {
    const q = I.build(id, "2026-12-24"); assert.ok(q, id);
    const r = V.answer(q, ctx);
    if (id === "independence") continue; // not on this school's dates: an honest 'I do not see it' answer
    assert.notStrictEqual(r.kind, "unknown", id + ": " + q);
  }
  assert.strictEqual(V.answer(I.build("other_family"), ctx).kind, "private");
});
test("a school_on_date intent needs a good date", () => {
  assert.strictEqual(I.build("school_on_date", "garbage"), null);
  assert.strictEqual(I.build("school_on_date", "2026-12-24"), "is there school on 24 dec");
  assert.strictEqual(I.build("nonsense"), null);
});
test("function: picks a known type, never an invented one", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  await withFetch('{"id":"meal_next","date":null}', async () => assert.deepStrictEqual(JSON.parse((await fn.handler(ev({ q: "kab hai mera khana", today: "2026-12-18" }))).body), { id: "meal_next", date: null }));
  await withFetch('{"id":"delete_everything","date":null}', async () => assert.strictEqual(JSON.parse((await fn.handler(ev({ q: "anything at all", today: "2026-12-18" }))).body).id, "none"));
  await withFetch("not json at all", async () => assert.strictEqual(JSON.parse((await fn.handler(ev({ q: "anything at all", today: "2026-12-18" }))).body).id, "none"));
  await withFetch('{"id":"school_on_date","date":"2026-12-24"}', async () => assert.strictEqual(JSON.parse((await fn.handler(ev({ q: "school on the 24th?", today: "2026-12-18" }))).body).date, "2026-12-24"));
  await withFetch('{"id":"school_on_date","date":"nope"}', async () => assert.strictEqual(JSON.parse((await fn.handler(ev({ q: "school on the 24th?", today: "2026-12-18" }))).body).id, "none"));
});
test("function: sends only the question words and today, no names, and tells Claude to only sort", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key"; let seen = "";
  await withFetch(b => { seen = b.messages[0].content; return '{"id":"none"}'; }, () => fn.handler(ev({ q: "tell me about my day", today: "2026-12-18", mine: ["Anagha"], className: "Brahmakamala" })));
  assert.doesNotMatch(seen, /Anagha|Brahmakamala/);
  assert.match(seen, /never answer/i);
});
test("function: no key, kill switch, wrong origin, bad method, too short all fail safe", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  assert.strictEqual(JSON.parse((await fn.handler(ev({ q: "some question here" }))).body).id, "none");
  process.env.ANTHROPIC_API_KEY = "k"; process.env.VOICE_AI_KILL_SWITCH = "1";
  assert.strictEqual(JSON.parse((await fn.handler(ev({ q: "some question here" }))).body).reason, "switched_off");
  delete process.env.VOICE_AI_KILL_SWITCH;
  assert.strictEqual((await fn.handler(ev({ q: "x" }, { origin: "https://evil.example" }))).statusCode, 403);
  assert.strictEqual((await fn.handler({ httpMethod: "GET", headers: {} })).statusCode, 405);
  assert.strictEqual(JSON.parse((await fn.handler(ev({ q: "hi" }))).body).id, "none");
});
test("function: Claude being down gives 'none', not an error", async () => {
  process.env.ANTHROPIC_API_KEY = "k"; const real = global.fetch;
  global.fetch = async () => { throw new Error("down"); };
  try { assert.strictEqual(JSON.parse((await fn.handler(ev({ q: "some question here", today: "2026-12-18" }))).body).id, "none"); } finally { global.fetch = real; }
});
