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
    // The call-out: a solid green card right under the school update, so every parent sees it on the first screen.
    "#voiceAsk{margin:12px 0;background:#1f7a55;color:#fff;border-radius:16px;padding:14px 14px 12px;box-shadow:0 6px 18px rgba(31,122,85,.22)}",
    "#voiceAsk .vbtn{display:flex;align-items:center;gap:12px;width:100%;padding:0;border:0;background:none;color:#fff;font:inherit;cursor:pointer;text-align:left}",
    "#voiceAsk .vmic{flex:none;width:48px;height:48px;border-radius:50%;background:#fff;color:#1f7a55;display:flex;align-items:center;justify-content:center;animation:vring 1.6s ease-out 3}",
    "@keyframes vring{0%{box-shadow:0 0 0 0 rgba(255,255,255,.6)}100%{box-shadow:0 0 0 14px rgba(255,255,255,0)}}",
    "#voiceAsk .vnew{display:inline-block;background:#ffd66b;color:#5a3b00;font-size:11px;font-weight:800;letter-spacing:.06em;padding:2px 7px;border-radius:999px;margin:0 0 3px}",
    "#voiceAsk .vt{display:block;font-weight:800;font-size:18px;line-height:1.2}",
    "#voiceAsk .vsub{display:block;font-weight:400;font-size:13.5px;color:#e3f3ea;margin-top:2px}",
    "#voiceAsk .vchips{display:flex;gap:6px;flex-wrap:wrap;margin-top:11px}",
    "#voiceAsk .vchip{border:1px solid rgba(255,255,255,.45);background:rgba(255,255,255,.12);color:#fff;border-radius:999px;padding:7px 11px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;min-height:34px}",
    "#voiceFab{position:fixed;right:14px;bottom:calc(70px + env(safe-area-inset-bottom));z-index:50;width:52px;height:52px;border-radius:50%;border:0;background:#1f7a55;color:#fff;display:none;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer}",
    "#voiceFab.show{display:flex}",
    "body.choosing #voiceFab,body:has(#sheetHost .sheet) #voiceFab{display:none}",
    "@media (prefers-reduced-motion:reduce){#voiceAsk .vmic{animation:none}}",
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

  // "New" shows for the first three weeks, then the card stays without it.
  var NEW_UNTIL = Date.parse("2027-01-11T00:00:00+05:30");
  var card = el("div"); card.id = "voiceAsk"; card.setAttribute("data-area", "Ask by voice");
  var b = el("button", "vbtn"); b.type = "button"; b.setAttribute("data-t", "Ask by voice");
  var ic = el("span", "vmic"); ic.innerHTML = MIC; b.appendChild(ic);
  var tx = el("span");
  if (Date.now() < NEW_UNTIL) tx.appendChild(el("span", "vnew", "NEW"));
  tx.appendChild(el("span", "vt", "Ask by voice"));
  tx.appendChild(el("span", "vsub", SR ? "Tap the mic and ask about any school date." : "Type a question about any school date."));
  b.appendChild(tx); b.onclick = openAsk; card.appendChild(b);
  // One tap asks a common question straight away, for parents who would rather not speak.
  var chips = el("div", "vchips");
  [["My meal day", "When is my meal day?"], ["Next holiday", "When is the next holiday?"], ["Next half day", "When is the next half day?"]].forEach(function (c) {
    var ch = el("button", "vchip", c[0]); ch.type = "button"; ch.onclick = function () { ask(c[1]); }; chips.appendChild(ch);
  });
  card.appendChild(chips);
  // Right under the school update (it stays first), and above the child picker, so it is on the first screen.
  var top = document.getElementById("topNotice"), anchor = document.getElementById("yourDay");
  if (top && top.parentNode) top.parentNode.insertBefore(card, top.nextSibling);
  else if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(card, anchor);

  // Once the card scrolls away, a round mic button stays above the Feedback button.
  var fab = el("button"); fab.id = "voiceFab"; fab.type = "button"; fab.innerHTML = MIC.replace('width="20" height="20"', 'width="24" height="24"');
  fab.setAttribute("aria-label", "Ask by voice"); fab.setAttribute("data-area", "Ask by voice button"); fab.onclick = openAsk;
  document.body.appendChild(fab);
  if (window.IntersectionObserver) {
    new IntersectionObserver(function (en) {
      var e = en[en.length - 1]; fab.classList.toggle("show", !e.isIntersecting && e.boundingClientRect.top < 0);
    }).observe(card);
  }
})();
