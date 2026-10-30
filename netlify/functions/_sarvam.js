"use strict";
// One place that talks to Sarvam (Indian language speech and translation) for the calendar page.
// The key lives only on the server. Tests replace the network call with _setFetchForTest.
let testFetch = null;
function _setFetchForTest(fn) { testFetch = fn; }
function configured() { return !!process.env.SARVAM_API_KEY; }
function call(url, init) {
  const headers = Object.assign({ "api-subscription-key": process.env.SARVAM_API_KEY }, init.headers || {});
  return (testFetch || fetch)(url, Object.assign({}, init, { headers, signal: AbortSignal.timeout(25000) }));
}

const LANGS = { hi: "hi-IN", kn: "kn-IN", ta: "ta-IN", ml: "ml-IN", en: "en-IN" };

// Speech to English text. audio is a Buffer. Resolves to { text } or { error }.
async function speechToEnglish(audio, mimeType) {
  const m = String(mimeType || "").toLowerCase();
  const ext = m.includes("ogg") ? "ogg" : m.includes("wav") ? "wav" : m.includes("webm") ? "webm" : m.includes("mp3") || m.includes("mpeg") ? "mp3" : "m4a";
  const form = new FormData();
  form.append("file", new Blob([audio], { type: m || "audio/mp4" }), "voice." + ext);
  form.append("model", "saaras:v3");
  form.append("mode", "translate"); // any Indian language in, English out
  let res;
  try { res = await call("https://api.sarvam.ai/speech-to-text", { method: "POST", body: form }); } catch (e) { return { error: "api_call_failed" }; }
  if (!res.ok) return { error: "api_call_failed", status: res.status };
  let data; try { data = await res.json(); } catch (e) { return { error: "api_call_failed" }; }
  const text = data && data.transcript ? String(data.transcript).trim() : "";
  return text ? { text } : { error: "no_speech" };
}

// English text to another language. Long text is cut at line breaks so each piece stays under the limit.
async function translate(text, lang) {
  const code = LANGS[lang];
  if (!code || lang === "en") return { error: "bad_lang" };
  const pieces = []; let cur = "";
  String(text).split("\n").forEach(line => {
    if ((cur + "\n" + line).length > 1800 && cur) { pieces.push(cur); cur = line; } else cur = cur ? cur + "\n" + line : line;
  });
  if (cur) pieces.push(cur);
  if (pieces.length > 5) return { error: "too_long" };
  const out = [];
  for (const p of pieces) {
    let res;
    try {
      res = await call("https://api.sarvam.ai/translate", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: p.slice(0, 1900), source_language_code: "en-IN", target_language_code: code, model: "sarvam-translate:v1", mode: "formal", numerals_format: "international" }) });
    } catch (e) { return { error: "api_call_failed" }; }
    if (!res.ok) return { error: "api_call_failed", status: res.status };
    let data; try { data = await res.json(); } catch (e) { return { error: "api_call_failed" }; }
    if (!data || !data.translated_text) return { error: "api_call_failed" };
    out.push(String(data.translated_text).trim());
  }
  return { text: out.join("\n") };
}

module.exports = { configured, speechToEnglish, translate, LANGS, _setFetchForTest };
