/* Voice for the parent planner: tap the mic, ask about dates, hear and read the answer.
   English only for now. The words are turned into text by the phone's own speech service
   (the browser may send the audio to its maker to do that). We keep nothing: no audio, no text. */
(function () {
  "use strict";
  var P = window.VaaraPlanner, V = window.VaaraVoice;
  if (!P || !V) return;
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition, TTS = window.speechSynthesis;
  var host = document.getElementById("sheetHost");
  if (!host) return;

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

  var css = document.createElement("style");
  css.textContent = [
    "#voiceAsk{margin:0 0 12px}",
    "#voiceAsk .vbtn{display:flex;align-items:center;gap:10px;width:100%;padding:12px 14px;border:1px solid #cfe8da;background:#eaf7f0;color:#1f2a24;border-radius:14px;font:inherit;font-weight:700;font-size:15px;cursor:pointer;text-align:left}",
    "#voiceAsk .vmic{flex:none;width:34px;height:34px;border-radius:50%;background:#2f9e6f;color:#fff;display:flex;align-items:center;justify-content:center}",
    "#voiceAsk .vsub{display:block;font-weight:400;font-size:12.5px;color:#66726b;margin-top:1px}",
    ".sheet.vsheet{padding-bottom:26px}",
    ".vsheet .vq{font-size:13px;color:#66726b;margin:2px 0 8px}",
    ".vsheet .va{font-size:18px;line-height:1.4;font-weight:600;margin:6px 0 14px}",
    ".vsheet .vrow{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}",
    ".vsheet .vlisten{display:flex;flex-direction:column;align-items:center;gap:10px;padding:10px 0 4px}",
    ".vsheet .vbig{width:76px;height:76px;border-radius:50%;border:0;background:#2f9e6f;color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer}",
    ".vsheet .vbig.on{background:#d64545;animation:vpulse 1.2s infinite}",
    "@keyframes vpulse{0%{box-shadow:0 0 0 0 rgba(214,69,69,.45)}100%{box-shadow:0 0 0 22px rgba(214,69,69,0)}}",
    ".vsheet .vtype{display:flex;gap:8px;margin-top:10px}",
    ".vsheet .vtype input{flex:1;min-width:0;padding:11px 12px;border:1px solid #e4ece7;border-radius:12px;font:inherit;font-size:16px}",
    ".vsheet .vnote{font-size:12px;color:#66726b;margin-top:14px;line-height:1.4}"
  ].join("");
  document.head.appendChild(css);

  var MIC = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  var rec = null;

  function stopAll() { seq++; try { if (rec) { rec.onend = rec.onresult = rec.onerror = null; rec.abort(); } } catch (e) {} rec = null; try { if (TTS) TTS.cancel(); } catch (e) {} }
  function close() { stopAll(); host.textContent = ""; }
  function speak(t) {
    try { if (!TTS) return; TTS.cancel(); var u = new SpeechSynthesisUtterance(t); u.lang = "en-IN"; u.rate = 1; TTS.speak(u); } catch (e) {}
  }
  function shell(title) {
    stopAll(); host.textContent = "";
    var box = el("div", "sheet vsheet"); box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Ask about dates");
    var x = el("button", "x", "\u00d7"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.onclick = close; box.appendChild(x);
    box.appendChild(el("h3", "", title));
    host.appendChild(box);
    return box;
  }
  function note(box) { box.appendChild(el("div", "vnote", "I only use the school dates on this page, and I keep nothing you say. Your phone's own speech service may process your voice to turn it into words.")); }

  function showAnswer(q, r) {
    var box = shell(r.kind === "unknown" ? "I don't have that" : "Answer");
    if (q) box.appendChild(el("div", "vq", "You asked: " + q));
    box.appendChild(el("div", "va", r.text));
    var row = el("div", "vrow");
    (r.actions || []).forEach(function (a) {
      var b = el("button", "btn", a.label); b.type = "button";
      b.onclick = function () { close(); try { P.act(a.id, a.arg); } catch (e) {} };
      row.appendChild(b);
    });
    if (TTS) { var pl = el("button", "btn ghost", "Play again"); pl.type = "button"; pl.onclick = function () { speak(r.text); }; row.appendChild(pl); }
    var ask = el("button", "btn ghost", "Ask another"); ask.type = "button"; ask.onclick = openAsk; row.appendChild(ask);
    box.appendChild(row);
    speak(r.text);
  }
  // The page's own rules answer first. Only when they cannot place the question, its words (nothing else) go to
  // Claude to pick which known question it is; the page's engine still writes the answer from the school's dates.
  var seq = 0;
  function viaAi(q, ctx, mine) {
    var I = window.VaaraVoiceIntents; if (!I || !window.fetch) return Promise.resolve(null);
    var ctl = window.AbortController ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, 7000);
    return fetch("/.netlify/functions/voice-intent", { method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl ? ctl.signal : undefined, body: JSON.stringify({ q: q, today: ctx.today }) })
      .then(function (r) { clearTimeout(timer); return r.json(); })
      .then(function (j) { var plain = j && j.id && j.id !== "none" ? I.build(j.id, j.date) : null; return plain ? V.answer(plain, ctx) : null; })
      .catch(function () { clearTimeout(timer); return null; });
  }
  function ask(q) {
    var ctx = P.ctx(), r; try { r = V.answer(q, ctx); } catch (e) { r = { kind: "unknown", text: V.NOT_THERE, actions: [] }; }
    if (r.kind !== "unknown") return showAnswer(q, r);
    var box = shell("One moment"), me = seq;
    box.appendChild(el("div", "vq", "You asked: " + q));
    box.appendChild(el("div", "va", "Let me check that..."));
    viaAi(q, ctx).then(function (r2) { if (me !== seq) return; showAnswer(q, r2 || r); });
  }
  function typedRow(box) {
    var f = el("form", "vtype"), inp = el("input"); inp.type = "text"; inp.placeholder = "Or type: when is the next holiday?"; inp.setAttribute("aria-label", "Type your question"); inp.autocomplete = "off";
    var go = el("button", "btn", "Ask"); go.type = "submit"; f.appendChild(inp); f.appendChild(go);
    f.onsubmit = function (e) { e.preventDefault(); if (inp.value.trim()) ask(inp.value.trim()); };
    box.appendChild(f);
  }
  function openAsk() {
    var box = shell("Ask about dates");
    var wrap = el("div", "vlisten"), big = el("button", "vbig"); big.type = "button"; big.innerHTML = MIC; big.setAttribute("aria-label", "Tap and speak");
    var say = el("div", "vq", SR ? "Tap the mic and ask. For example: when is my meal day?" : "Voice is not available in this browser. Type your question.");
    wrap.appendChild(big); wrap.appendChild(say); box.appendChild(wrap);
    typedRow(box); note(box);
    if (!SR) { big.style.display = "none"; return; }
    function listen() {
      stopAll();
      try { rec = new SR(); } catch (e) { say.textContent = "I could not start the microphone. Please type your question."; return; }
      rec.lang = "en-IN"; rec.interimResults = false; rec.maxAlternatives = 1; rec.continuous = false;
      var got = false;
      rec.onresult = function (ev) { got = true; var t = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : ""; ask(t); };
      rec.onerror = function (ev) { big.classList.remove("on"); say.textContent = ev && (ev.error === "not-allowed" || ev.error === "service-not-allowed") ? "The microphone is blocked. Allow it in your browser, or type your question." : "I did not catch that. Tap the mic and try again."; };
      rec.onend = function () { big.classList.remove("on"); if (!got && say.textContent.indexOf("Listening") === 0) say.textContent = "I did not catch that. Tap the mic and try again."; };
      try { rec.start(); big.classList.add("on"); say.textContent = "Listening..."; } catch (e) { say.textContent = "Please type your question."; }
    }
    big.onclick = function () { if (big.classList.contains("on")) { try { rec.stop(); } catch (e) {} } else listen(); };
    listen();
  }

  var card = el("div"); card.id = "voiceAsk";
  var b = el("button", "vbtn"); b.type = "button";
  var ic = el("span", "vmic"); ic.innerHTML = MIC; b.appendChild(ic);
  var tx = el("span", "", "Ask about dates"); tx.appendChild(el("span", "vsub", "Say it or type it. Meal day, holidays, half days.")); b.appendChild(tx);
  b.onclick = openAsk; card.appendChild(b);
  var anchor = document.getElementById("yourDay");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(card, anchor);
})();
