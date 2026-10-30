// Voice and translation for the calendar. Sarvam (the speech and translation service) is FAKED here,
// so these tests prove the rules around it (who may call, what is refused, what is sent, that nothing leaks),
// NOT that Sarvam turns a real Kannada voice note into good English or translates well. That needs the real key.
const test = require("node:test");
const assert = require("node:assert");
const sarvam = require("../netlify/functions/_sarvam.js");
const voice = require("../netlify/functions/calendar-voice.js");
const xl = require("../netlify/functions/calendar-translate.js");

process.env.SARVAM_API_KEY = "test-key-not-real";
const post = (fn, body, headers) => fn.handler({ httpMethod: "POST", headers: headers || {}, body: JSON.stringify(body) });
const AUDIO = Buffer.from("fake audio bytes").toString("base64");
const ok = (obj) => ({ ok: true, status: 200, json: async () => obj });

test("voice: a recording comes back as English text, and the key stays on the server", async () => {
  voice._resetLimitForTest();
  let seen;
  sarvam._setFetchForTest(async (url, init) => { seen = { url, init }; return ok({ transcript: "Dentist on Tuesday at 4 PM. Parent meeting on Friday." }); });
  const r = JSON.parse((await post(voice, { audio: AUDIO, mimeType: "audio/webm;codecs=opus" }, { origin: "http://localhost:8888" })).body);
  assert.equal(r.text, "Dentist on Tuesday at 4 PM. Parent meeting on Friday.");
  assert.equal(seen.url, "https://api.sarvam.ai/speech-to-text");
  assert.equal(seen.init.headers["api-subscription-key"], "test-key-not-real");
  assert.ok(!JSON.stringify(r).includes("test-key"), "the key is never in the reply");
  assert.equal(seen.init.body.get("mode"), "translate", "any Indian language in, English out");
});

test("voice: refusals - other sites, other methods, no sound, huge files, odd types, no key, kill switch", async () => {
  voice._resetLimitForTest();
  sarvam._setFetchForTest(async () => ok({ transcript: "hi" }));
  assert.equal((await post(voice, { audio: AUDIO }, { origin: "https://evil.example" })).statusCode, 403);
  assert.equal((await voice.handler({ httpMethod: "GET", headers: {} })).statusCode, 405);
  assert.equal((await voice.handler({ httpMethod: "POST", headers: {}, body: "{nope" })).statusCode, 400);
  assert.equal(JSON.parse((await post(voice, {})).body).error, "no_audio");
  assert.equal(JSON.parse((await post(voice, { audio: "not base64 !!" })).body).error, "no_audio");
  assert.equal(JSON.parse((await post(voice, { audio: "A".repeat(3 * 1024 * 1024 + 4) })).body).error, "too_big");
  assert.equal(JSON.parse((await post(voice, { audio: AUDIO, mimeType: "text/html" })).body).error, "bad_type");
  const saved = process.env.SARVAM_API_KEY; delete process.env.SARVAM_API_KEY;
  assert.equal(JSON.parse((await post(voice, { audio: AUDIO })).body).error, "not_configured");
  process.env.SARVAM_API_KEY = saved;
  process.env.CALENDAR_PARSE_KILL_SWITCH = "1";
  try { assert.equal(JSON.parse((await post(voice, { audio: AUDIO })).body).error, "switched_off"); } finally { delete process.env.CALENDAR_PARSE_KILL_SWITCH; }
});

test("voice: silence, a failing service and a flood are each a plain reason", async () => {
  voice._resetLimitForTest();
  sarvam._setFetchForTest(async () => ok({ transcript: "   " }));
  assert.equal(JSON.parse((await post(voice, { audio: AUDIO })).body).error, "no_speech");
  sarvam._setFetchForTest(async () => ({ ok: false, status: 500, json: async () => ({}) }));
  assert.equal(JSON.parse((await post(voice, { audio: AUDIO })).body).error, "api_call_failed");
  sarvam._setFetchForTest(async () => { throw new Error("network"); });
  assert.equal(JSON.parse((await post(voice, { audio: AUDIO })).body).error, "api_call_failed");
  voice._resetLimitForTest();
  sarvam._setFetchForTest(async () => ok({ transcript: "x" }));
  let last; for (let i = 0; i < 32; i++) last = JSON.parse((await post(voice, { audio: AUDIO }, { "x-nf-client-connection-ip": "8.8.8.8" })).body);
  assert.equal(last.error, "slow_down");
});

test("translate: the week goes to the chosen language, long text is cut at line breaks, English is not a target", async () => {
  xl._resetLimitForTest();
  const calls = [];
  sarvam._setFetchForTest(async (url, init) => { const b = JSON.parse(init.body); calls.push(b); return ok({ translated_text: "[" + b.target_language_code + "] " + b.input.split("\n").length + " lines" }); });
  const r = JSON.parse((await post(xl, { text: "This week\nMon 9 Nov: Deepavali, school", lang: "kn" })).body);
  assert.equal(r.text, "[kn-IN] 2 lines");
  assert.equal(calls[0].source_language_code, "en-IN");
  assert.equal(calls[0].model, "sarvam-translate:v1");
  for (const [lang, code] of [["hi", "hi-IN"], ["ta", "ta-IN"], ["ml", "ml-IN"]]) assert.match(JSON.parse((await post(xl, { text: "x", lang })).body).text, new RegExp(code));
  calls.length = 0;
  const long = Array.from({ length: 80 }, (_, i) => "Day " + i + ": " + "word ".repeat(10)).join("\n");
  const r2 = JSON.parse((await post(xl, { text: long, lang: "hi" })).body);
  assert.ok(calls.length > 1 && calls.every(c => c.input.length <= 1900), "each piece is under the service limit");
  assert.ok(!r2.error);
  assert.equal(JSON.parse((await post(xl, { text: "x", lang: "en" })).body).error, "bad_lang");
  assert.equal(JSON.parse((await post(xl, { text: "x", lang: "fr" })).body).error, "bad_lang");
  assert.equal(JSON.parse((await post(xl, { text: "  ", lang: "hi" })).body).error, "empty");
  assert.equal(JSON.parse((await post(xl, { text: "x".repeat(6001), lang: "hi" })).body).error, "too_long");
  assert.equal((await post(xl, { text: "x", lang: "hi" }, { origin: "https://evil.example" })).statusCode, 403);
});

test("translate: a failing service gives a plain reason and the text is never logged", async () => {
  xl._resetLimitForTest();
  const logged = []; const orig = console.log; console.log = (...a) => logged.push(a.join(" "));
  try {
    sarvam._setFetchForTest(async () => ({ ok: false, status: 429, json: async () => ({}) }));
    assert.equal(JSON.parse((await post(xl, { text: "Dentist for Vidya SECRETTITLE", lang: "hi" })).body).error, "api_call_failed");
    sarvam._setFetchForTest(async () => ok({}));
    assert.equal(JSON.parse((await post(xl, { text: "x", lang: "hi" })).body).error, "api_call_failed");
  } finally { console.log = orig; }
  assert.ok(logged.length > 0 && logged.every(l => !l.includes("SECRETTITLE")), logged.join("|"));
});
