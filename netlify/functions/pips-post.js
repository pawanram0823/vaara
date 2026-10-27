// ═══════ PIP'S POST ═══════
// A parent types a child's name and the question the child asked. Pip (writer)
// fills in a mission, code checks what code can, a second model (checker) tries
// to reject it, and only then does the parent see it. Any failure, refusal or
// timeout returns a fixed library mission instead. Rules: see _pips-rules.js.
//
// Kept standalone like guest-board: own page (pips-post.html), own function,
// no change to index.html. v1 stores NOTHING (no question, no name, no
// mission), so there is no shared library and no auditor yet; see PIPS_POST.md.
const rules = require("./_pips-rules");
const allowedOrigins = require("./_allowed-origins");

const WRITER_MODEL = "claude-haiku-4-5-20251001";
const CHECKER_MODEL = "claude-sonnet-5";
const BUDGET_MS = 22000;       // total time before we give up and send the library mission
const CALL_MS = 9000;          // one model call

let callerOverride = null;     // tests inject a fake model
async function callModel(apiKey, model, prompt, maxTokens, timeoutMs) {
  if (callerOverride) return callerOverride(model, prompt);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }),
    });
    if (!response.ok) return { error: "api_call_failed" };
    const data = await response.json();
    if (data.stop_reason === "max_tokens") return { error: "truncated" };
    const text = (data.content || []).find(b => b.type === "text")?.text || "";
    return { text };
  } catch (e) {
    return { error: e.name === "AbortError" ? "timeout" : "server_exception" };
  } finally {
    clearTimeout(timeoutId);
  }
}

// Best-effort per-instance limit. Serverless instances do not share memory, so
// this slows a loop but is NOT a real cap; the real cap is a Netlify rate-limit
// rule or a stored counter, which needs Pawan's say-so (see PIPS_POST.md).
const hits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < 3600000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 500) hits.clear();
  return recent.length > 8;
}

function reply(code, obj) {
  return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) };
}

function library(question, why) {
  return { kind: "library", reason: why, mission: rules.pickLibrary(question) };
}

// Runs writer -> code check -> checker, with one retry. Returns a mission or null.
async function makeMission(apiKey, question, deadline) {
  let retryReason = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (Date.now() > deadline - 4000) return { fail: "timeout" };
    const w = await callModel(apiKey, WRITER_MODEL, rules.writerPrompt(question, retryReason), 1200, CALL_MS);
    if (w.error) return { fail: w.error };
    const parsed = rules.parseJson(w.text);
    if (parsed && parsed.refuse === true) return { fail: "pip_unsure" };
    if (!parsed) { retryReason = "the reply was not valid JSON"; continue; }
    const problems = rules.codeCheck(parsed);
    if (problems.length) { retryReason = problems.join("; "); continue; }

    if (Date.now() > deadline - 2000) return { fail: "timeout" };
    const c = await callModel(apiKey, CHECKER_MODEL, rules.checkerPrompt(question, parsed), 400, CALL_MS);
    if (c.error) return { fail: c.error };
    const verdict = rules.parseJson(c.text);
    // Anything but an explicit approval is a rejection.
    if (!verdict || verdict.approve !== true) {
      retryReason = (verdict && Array.isArray(verdict.reasons) && verdict.reasons.join("; ").slice(0, 300)) || "the checker could not approve it";
      continue;
    }
    return { mission: parsed };
  }
  return { fail: "rejected_twice" };
}

exports.handler = async (event) => {
  const origin = (event.headers && (event.headers.origin || event.headers.Origin)) || "";
  if (origin && !allowedOrigins.includes(origin) && !/^http:\/\/localhost(:\d+)?$/.test(origin)) {
    return reply(403, { error: "origin_not_allowed" });
  }
  if (event.httpMethod !== "POST") return reply(405, { error: "post_only" });

  let body = {};
  try { body = JSON.parse(event.body || "{}"); } catch (e) {}
  const name = rules.cleanName(body.name);
  const question = rules.cleanQuestion(body.question);
  if (!name) return reply(400, { error: "bad_name" });
  if (!question) return reply(400, { error: "bad_question" });

  const ip = (event.headers && (event.headers["x-nf-client-connection-ip"] || event.headers["x-forwarded-for"])) || "unknown";
  if (tooMany(ip)) return reply(429, { error: "slow_down" });

  // Refusal list first: the question never reaches a model.
  if (rules.isRefused(question)) return reply(200, { name, ...library(question, "refused") });

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey && !callerOverride) return reply(200, { name, ...library(question, "not_configured") });

  const out = await makeMission(apiKey, question, Date.now() + BUDGET_MS);
  if (!out.mission) {
    console.log("pips-post fallback: " + out.fail); // reason code only, never the name or question
    return reply(200, { name, ...library(question, out.fail) });
  }
  return reply(200, { name, kind: "new", mission: out.mission });
};

exports._setCallerForTest = (fn) => { callerOverride = fn; };
exports._resetLimitForTest = () => hits.clear();
exports._makeMission = makeMission;
