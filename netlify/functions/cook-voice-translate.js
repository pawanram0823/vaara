// Translates a voice note (e.g. the cook replying in Hindi/Kannada/Tamil to
// the plan sent via "Send to Cook") straight into English text. Uses
// Sarvam's current recommended path: /speech-to-text with model saaras:v3
// and mode "translate" -- NOT the legacy /speech-to-text-translate endpoint
// (saaras:v2.5), which Sarvam's own docs mark for deprecation.
//
// REST endpoint caps audio at 30 seconds. Longer clips need the Batch API,
// a separate, bigger build -- not attempted here.
const SARVAM_API_KEY = process.env.SARVAM_API_KEY;

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method not allowed" };
  }
  // Only the Vaara site itself may call this (it spends the Anthropic/Sarvam balance). Headers can be spoofed, so the
  // per-IP limit below is the second lock: a loop from one address stops after a handful of calls.
  {
    const origin = (event.headers && (event.headers.origin || event.headers.referer)) || "";
    if (!require("./_allowed-origins").some(o => origin.startsWith(o))) return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }
  if (await require("./_rate-limit").overLimit(event, "cookvoice", 30, 10 * 60 * 1000)) return require("./_rate-limit").TOO_MANY;
  if (!SARVAM_API_KEY) {
    return { statusCode: 500, body: JSON.stringify({ error: "SARVAM_API_KEY not configured on server" }) };
  }

  let body;
  try {
    body = JSON.parse(event.body);
  } catch (e) {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) };
  }

  const { audioBase64, mimeType } = body;
  if (!audioBase64) {
    return { statusCode: 400, body: JSON.stringify({ error: "Missing audio" }) };
  }

  try {
    const audioBuffer = Buffer.from(audioBase64, "base64");
    // Sarvam auto-detects codec from most containers; extension just needs
    // to roughly match so the multipart part looks sane to the API.
    const ext = (mimeType || "").includes("ogg") ? "ogg"
      : (mimeType || "").includes("wav") ? "wav"
      : (mimeType || "").includes("mp3") || (mimeType || "").includes("mpeg") ? "mp3"
      : "m4a";
    const blob = new Blob([audioBuffer], { type: mimeType || "audio/mp4" });
    const form = new FormData();
    form.append("file", blob, `voice-note.${ext}`);
    form.append("model", "saaras:v3");
    form.append("mode", "translate"); // -> English regardless of source language

    const response = await fetch("https://api.sarvam.ai/speech-to-text", {
      method: "POST",
      headers: { "api-subscription-key": SARVAM_API_KEY },
      body: form
    });

    if (!response.ok) {
      const err = await response.text();
      return { statusCode: 502, body: JSON.stringify({ error: "api_call_failed", detail: err.slice(0, 500) }) };
    }

    const data = await response.json();

    // Learned the hard way earlier today: don't trust one assumed field
    // name silently. If `transcript` isn't there, surface the actual raw
    // response so a mismatch is immediately diagnosable via the stats page
    // instead of another multi-hour blind debugging cycle.
    if (!data.transcript || !String(data.transcript).trim()) {
      return { statusCode: 200, body: JSON.stringify({ error: "no_transcript", raw: JSON.stringify(data).slice(0, 500) }) };
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        transcript: String(data.transcript).trim(),
        detectedLanguage: data.language_code || null
      })
    };

  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: "server_exception", detail: err.message }) };
  }
};
