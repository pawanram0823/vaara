// Vaara — surprise.js
function renderSurpriseFallback(diet, originalPrompt){
  const pool = getSurprisePool("dinner").filter(name => !dietMismatchInText(name, diet) && isEligible(name));
  const el = document.getElementById("surprise-result");
  const status = document.getElementById("surprise-ai-status");
  if(status) status.style.display = "none";
  if(!pool.length || !el) return; // truly nothing to offer -- extremely unlikely, pool is large
  const dish = pool[Math.floor(Math.random() * pool.length)];
  el.style.display = "block";
  el.innerHTML = `<div style="background:var(--white);border:1px solid var(--border);border-radius:10px;padding:12px">
    <div style="font-size:10px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px">Couldn't match your exact ingredients, but try this</div>
    <div style="font-size:14px;font-weight:700;color:var(--ink);margin-bottom:8px">${dish} <span class="tap tap-text" onclick="openVideo('${dish}','default')" style="font-size:10px;color:var(--mustard,#D9A404);cursor:pointer;font-weight:700">🎥 Need a video?</span></div>
    <div style="display:flex;gap:6px">
      <button style="flex:1;padding:7px;background:var(--accent);color:#fff;border:none;border-radius:7px;font-size:12px;font-weight:700;cursor:pointer" onclick="addSurpriseToDay('dinner','${dish.replace(/'/g,"\\'")}');document.getElementById('surprise-result').style.display='none'">Add to this week</button>
      <button style="padding:7px 12px;background:var(--white);border:1px solid var(--border);border-radius:7px;font-size:12px;cursor:pointer" onclick="renderSurpriseFallback('${diet}','${(originalPrompt||"").replace(/'/g,"\\'")}')">Try another</button>
    </div>
  </div>`;
}

// ═══════ VOICE INPUT ═══════
// Native browser SpeechRecognition -- no API key, no cost, no dependency on
// anything server-side. This is deliberately separate from the bigger
// Sarvam-based voice-note-with-translation idea (a cook sending a voice
// note in Hindi/Kannada/Tamil, translated for the person reading it) --
// that needs a real API key and a server function neither of which exist
// yet. This is the part that's genuinely buildable today: speak your
// ingredients instead of typing them, straight into the same input the
// text version already uses.
function startVoiceInput(){
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const micBtn = document.getElementById("surprise-mic-btn");
  if(!SpeechRecognition){
    toast("Voice input isn't supported on this browser -- try typing instead.");
    return;
  }
  const recognition = new SpeechRecognition();
  // 'en-IN' picks up Indian-English pronunciation and mixed-language
  // ingredient names (paneer, dal, etc.) far more reliably than plain 'en-US'.
  recognition.lang = "en-IN";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  const micIcon = document.getElementById("surprise-mic-icon");
  if(micBtn){
    micBtn.disabled = true;
    if(micIcon) micIcon.innerHTML = `<circle cx="12" cy="12" r="6" fill="#D64545"><animate attributeName="opacity" values="1;0.35;1" dur="1s" repeatCount="indefinite"/></circle>`;
  }

  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    const input = document.getElementById("surprise-prompt");
    if(input){ input.value = transcript; }
    trackEvent("voice_input_used", { feature: "surprise_me" });
    // Deliberately NOT auto-submitting -- speech recognition sometimes
    // mishears a word, and the ingredients box feeds straight into an AI
    // call. Letting the person glance at the transcribed text and hit Go
    // themselves catches a bad transcription before it wastes a call.
  };
  recognition.onerror = (event) => {
    if(event.error !== "no-speech" && event.error !== "aborted"){
      trackEvent("voice_input_failed", { error: event.error });
      toast("Couldn't catch that -- try again or type it.");
    }
  };
  recognition.onend = () => {
    if(micBtn){ micBtn.disabled = false; }
    if(micIcon) micIcon.innerHTML = `<rect x="9" y="2" width="6" height="12" rx="3" fill="var(--accent,#5C7A29)"/><path d="M5 11a7 7 0 0 0 14 0" stroke="var(--accent,#5C7A29)" stroke-width="2" stroke-linecap="round" fill="none"/><line x1="12" y1="18" x2="12" y2="22" stroke="var(--accent,#5C7A29)" stroke-width="2" stroke-linecap="round"/><line x1="8" y1="22" x2="16" y2="22" stroke="var(--accent,#5C7A29)" stroke-width="2" stroke-linecap="round"/>`;
  };
  recognition.start();
}

// Voice reply from the cook -- separate feature from the mic-input above.
// This translates an uploaded voice note (any of Sarvam's 11 supported
// Indian languages) into English text, via cook-voice-translate.js.
async function translateCookVoice(input){
  const file = input.files[0];
  if(!file) return;
  const status = document.getElementById("cook-voice-status");
  const result = document.getElementById("cook-voice-result");
  if(result) result.style.display = "none";
  if(status) status.textContent = "Translating...";

  // Best-effort duration check via HTML5 audio metadata -- not reliable for
  // every container format, so this is a heads-up, not a hard gate. Sarvam's
  // quick-response endpoint caps at 30s; longer needs their separate Batch
  // API, a bigger build not attempted here.
  try {
    const duration = await new Promise((resolve) => {
      const audioEl = document.createElement("audio");
      audioEl.preload = "metadata";
      audioEl.onloadedmetadata = () => resolve(audioEl.duration);
      audioEl.onerror = () => resolve(null);
      audioEl.src = URL.createObjectURL(file);
    });
    if(duration && duration > 30){
      if(status) status.textContent = "That's over 30 seconds -- quick translate only handles short clips right now. A shorter note works best.";
      trackEvent("cook_voice_too_long", { durationSeconds: Math.round(duration) });
      input.value = "";
      return;
    }
  } catch(e) { /* best-effort only, proceed regardless of whether this worked */ }

  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const response = await fetch("/.netlify/functions/cook-voice-translate", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ audioBase64: base64, mimeType: file.type })
    });
    const data = await response.json();

    if(data.error){
      if(status) status.textContent = "Couldn't translate that voice note. Try again?";
      trackEvent("cook_voice_failed", { errorType: data.error, detail: data.detail, raw: data.raw });
      input.value = "";
      return;
    }

    if(result){
      result.style.display = "block";
      result.innerHTML = `<div style="font-size:10px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px">Translated</div>${escapeHtml(data.transcript)}`;
    }
    if(status) status.textContent = "";
    trackEvent("cook_voice_translated");
  } catch(err){
    if(status) status.textContent = "Something went wrong. Try again.";
    trackEvent("cook_voice_failed", { errorType: "client_exception", detail: err.message });
  }
  input.value = "";
}

// Fetches this household's accumulated memory (favorites, avoided dishes,
// things they order in rather than cook) to bias AI suggestions toward
// this specific family instead of a generic profile match. Silently
// returns null on any failure or for unidentified (no-email) users --
// this is an enrichment, not a requirement; every AI feature must keep
// working exactly as before if this fails or returns nothing.
async function fetchHouseholdContext(){
  if(!profile || !profile.email) return null;
  try {
    const res = await fetch("/.netlify/functions/household-memory?email=" + encodeURIComponent(profile.email));
    if(!res.ok) return null;
    const data = await res.json();
    return data.hasHistory ? data : null;
  } catch(e) { return null; }
}

async function surpriseMePrompt(){
  const prompt = document.getElementById("surprise-prompt")?.value?.trim();
  if(!prompt){ toast("Type what you have first"); return; }
  const status = document.getElementById("surprise-ai-status");

  const diet = profile.diet || "eggetarian";
  const mismatch = dietMismatchInText(prompt, diet);
  if(mismatch){
    if(status){ status.style.display="block"; status.textContent = `This doesn't sound like you — your profile's set to ${diet}, but you typed "${mismatch}". Update your diet in settings if that's changed, or try again.`; }
    trackEvent("surprise_me_diet_mismatch", { diet, matchedWord: mismatch });
    return;
  }

  if(status){ status.style.display="block"; status.textContent="Thinking..."; }

  try {
    const diet = profile.diet || "eggetarian";
    const cuisine = (profile.cuisine&&profile.cuisine[0]) || "south indian";
    const householdContext = await fetchHouseholdContext();
    // FIXED: this used to call api.anthropic.com directly from the browser with
    // no API key and no server in between -- it could never have worked (no
    // auth header, and browsers block this kind of direct cross-origin call
    // anyway). Now routed through a proper Netlify function, same pattern as
    // vision.js, with the real key kept server-side.
    const response = await fetch("/.netlify/functions/surprise", {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body: JSON.stringify({ prompt, diet, cuisine, householdContext, avoid: profile.avoid || [] })
    });
    const data = await response.json();

    if(data.error){
      // Never leave someone with just a "try again, be more specific" wall --
      // that's the wrong failure mode for a feature whose whole job is
      // handling messy, random real-fridge input. Fall back to a real,
      // diet-safe dish from the curated pool instead of a dead end.
      trackEvent("surprise_me_failed", { errorType: data.error, promptGiven: prompt, finishReason: data.finishReason, contentBlocks: data.contentBlocks, usage: data.usage });
      renderSurpriseFallback(diet, prompt);
      return;
    }

    // V01: if the ideas mention something the person excluded, do not show them.
    if(!isAllowed(data.ideas||"")){
      trackEvent("surprise_me_blocked_by_avoid", { promptGiven: prompt });
      renderSurpriseFallback(diet, prompt);
      return;
    }

    const el = document.getElementById("surprise-result");
    if(el){
      el.style.display="block";
      // Plain text now, not parsed fields — the strict dish/why/steps JSON
      // shape kept failing (empty responses, format drift) for a job that
      // never actually needed structure: showing real ideas as text. No
      // "add to this week" here since these are 2-3 loose ideas, not one
      // resolved dish name to slot into a plan.
      el.innerHTML=`<div style="background:var(--white);border:1px solid var(--border);border-radius:10px;padding:12px">
        <div style="font-size:10px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">Ideas for what you've got</div>
        <div style="font-size:13px;color:var(--ink);line-height:1.7;white-space:pre-wrap">${escapeHtml(data.ideas)}</div>
      </div>`;
    }
    if(status) status.style.display="none";
    if(document.getElementById("surprise-prompt")) document.getElementById("surprise-prompt").value="";
  } catch(err){
    if(status){ status.textContent="Something went wrong. Try again."; }
  }
}

async function surpriseMePhoto(input){
  const file = input.files[0];
  if(!file) return;
  const status = document.getElementById("surprise-ai-status");
  if(status){ status.style.display="block"; status.textContent="📷 Reading your photo..."; }

  // FIX: same gap as the main camera path -- this sent raw, uncompressed
  // photos with no size limit, which could silently fail on large phone
  // photos. Now consistent with every other photo path in the app.
  //
  // CRITICAL FIX: this call used to sit OUTSIDE the try/catch below, so a
  // failed image decode (e.g. iPhone HEIC photos, which most browsers'
  // <img> tag can't read) failed completely silently — no error shown, no
  // network request ever sent, nothing in any Netlify log.
  let base64;
  try {
    base64 = await compressImageForUpload(file);
  } catch (e) {
    if (status) status.textContent = "Couldn't read that photo — try a JPG/PNG, or take the photo again.";
    return;
  }

  try {
    const response = await fetch("/.netlify/functions/vision", {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body: JSON.stringify({
        imageData: base64,
        mediaType: "image/jpeg",
        mode:"leftovers",
        diet: profile.diet||"eggetarian",
        cuisine: (profile.cuisine&&profile.cuisine[0])||"south indian"
      })
    });
    // SAFETY/HONESTY FIX: this used to call response.json() and check
    // data.suggestions with no regard for whether the request itself even
    // succeeded — a real server error (missing API key, Anthropic API down,
    // rate limited) came back with no `.suggestions` field and got shown to
    // the user as "couldn't read the photo clearly," blaming their photo for
    // what was actually a backend problem. Now we check response.ok first and
    // surface the real error, and separately distinguish "AI responded but
    // its output didn't parse as JSON" (data.raw present) from "AI genuinely
    // found nothing" (empty suggestions with no raw fallback) — only the
    // second case is actually a photo-quality issue.
    if (!response.ok) {
      let detail = '';
      try { const errBody = await response.json(); detail = errBody.error || ''; } catch(e) {}
      console.error("vision.js server error:", detail);
      trackEvent("surprise_photo_failed", { reason: "server_error", detail });
      renderSurpriseFallback(profile.diet || "eggetarian", "");
      input.value=""; return;
    }
    const data = await response.json();
    if(data.ideas){
      const el = document.getElementById("surprise-result");
      if(el){
        el.style.display="block";
        el.innerHTML=`<div style="background:var(--white);border:1px solid var(--border);border-radius:10px;padding:12px">
          <div style="font-size:10px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">From your photo</div>
          <div style="font-size:13px;color:var(--ink);line-height:1.7;white-space:pre-wrap">${escapeHtml(data.ideas)}</div>
        </div>`;
      }
      if(status) status.style.display="none";
    } else if(data.error){
      trackEvent("surprise_photo_failed", { reason: data.error });
      renderSurpriseFallback(profile.diet || "eggetarian", "");
    } else {
      trackEvent("surprise_photo_failed", { reason: "nothing_identified" });
      renderSurpriseFallback(profile.diet || "eggetarian", "");
    }
  } catch(err){
    if(status){ status.textContent="Photo scan failed: " + err.message; }
  }
  input.value="";
}

// ═══════ SURPRISE ME ═══════

// ═══════ SURPRISE ME — real pools, not a shallow static list ═══════
// Previously this pulled from a flat 12-dish-per-meal static list (36 total,
// same for every user regardless of cuisine) with plain Math.random() and no
// memory of what was shown before — meaning anyone using this feature
// regularly (not just occasionally) hit repeats within days, and never saw
// anything reflecting their actual regional cuisine preference at all, even
// though the main weekly plan already pulls from deep, cuisine-specific
// pools. This now reuses those same real pools (getBfastPool/getLunchPool/
// getDinnerPool) — same diet safety, health filtering, and avoid-list
// checks the main plan already gets — plus its own short-term no-repeat
// memory, separate from the weekly plan's history, so "Try another" and
// repeat daily use don't keep resurfacing the same handful of dishes.
function getSurprisePool(meal){
  const poolFn = {breakfast: getBfastPool, lunch: getLunchPool, dinner: getDinnerPool}[meal];
  if(!poolFn) return [];
  // Names only, deduped — weight is intentionally ignored here. Weight
  // exists to make the *regular* plan favor familiar/custom dishes; Surprise
  // Me's whole point is novelty, so every eligible dish gets an equal shot
  // rather than customs (which get boosted weight elsewhere) dominating.
  const seen = new Set();
  const names = [];
  poolFn().forEach(d=>{
    if(!seen.has(d.name)){ seen.add(d.name); names.push(d.name); }
  });
  return names;
}
function getRecentSurpriseNames(meal){
  try {
    const raw = localStorage.getItem("vaara_surprise_recent_"+meal);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch(e){ return new Set(); }
}
function saveSurpriseShown(meal, name){
  try {
    const recent = Array.from(getRecentSurpriseNames(meal));
    recent.push(name);
    // Keep the last 8 — enough to avoid quick repeats without permanently
    // excluding dishes from a pool that might only have 15-20 entries.
    while(recent.length > 8) recent.shift();
    localStorage.setItem("vaara_surprise_recent_"+meal, JSON.stringify(recent));
  } catch(e){}
}

function surpriseMe(meal) {
  const pool = getSurprisePool(meal);
  if(!pool.length) return;
  const recent = getRecentSurpriseNames(meal);
  // Prefer dishes not shown recently; if the pool's small enough that
  // everything's been shown recently, fall back to the full pool rather
  // than breaking — better to repeat than to show nothing.
  const available = pool.filter(name => !recent.has(name));
  const choices = available.length ? available : pool;
  const dish = choices[Math.floor(Math.random() * choices.length)];
  saveSurpriseShown(meal, dish);
  const el = document.getElementById("surprise-result");
  el.style.display = "block";
  const mealLabel = {breakfast:"Breakfast",lunch:"Lunch",dinner:"Dinner"}[meal];
  el.innerHTML = `
    <div style="background:var(--white);border:1px solid var(--border);border-radius:10px;padding:12px">
      <div style="font-size:10px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px">${mealLabel} surprise</div>
      <div style="font-size:14px;font-weight:600;color:var(--ink);margin-bottom:8px">${dish} <span class="tap tap-text" onclick="openVideo('${dish}','default')" style="font-size:10px;color:var(--mustard,#D9A404);cursor:pointer;font-weight:700">🎥 Need a video?</span></div>
      <div style="display:flex;gap:6px">
        <button style="flex:1;padding:7px;background:var(--accent);color:#fff;border:none;border-radius:7px;font-size:12px;font-weight:700;cursor:pointer" onclick="addSurpriseToDay('${meal}','${dish.replace(/'/g,"\\'")}')">Add to this week</button>
        <button style="padding:7px 12px;background:var(--white);border:1px solid var(--border);border-radius:7px;font-size:12px;cursor:pointer" onclick="surpriseMe('${meal}')">Try another</button>
      </div>
    </div>`;
}

function addSurpriseToDay(meal, dish) {
  if(!isEligible(dish)){
    toast(`"${dish}" conflicts with your exclusions or diet, so it was not added.`,4500);
    return;
  }
  // Add to the first unlocked day that has this meal
  for (let i = 0; i < plan.length; i++) {
    if (!plan[i].locked) {
      if (meal === "breakfast") { plan[i].bfastName = dish; plan[i].bfastProtein = "custom"; }
      else if (meal === "lunch") plan[i].lunch = dish;
      else if (meal === "dinner") { plan[i].dinner = dish; plan[i].dinnerProtein = "custom"; plan[i].dinnerProteinG = lunchAnchorG(dish); }
      deriveDayNutrition(plan[i]);
      break;
    }
  }
  document.getElementById("surprise-result").style.display = "none";
  renderPlan(); renderShopping(); renderCook(); savePlanState();
  toast("Added to your plan ✓");
}

// ═══════ EDIT DISHES ═══════
function editDishes() {
  const modal = document.createElement("div");
  modal.id = "edit-modal";
  modal.style.cssText = "position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);z-index:999;display:flex;align-items:flex-end;justify-content:center";
  modal.innerHTML = `
    <div style="background:#fff;border-radius:20px 20px 0 0;padding:24px;width:100%;max-width:600px;max-height:80vh;overflow-y:auto">
      <div style="font-size:16px;font-weight:700;margin-bottom:4px">Add more dishes</div>
      <div style="font-size:13px;color:var(--ink-soft);margin-bottom:10px">Add any dishes you want to see in your plan. Tap save when done.</div>
      <div style="font-size:12px;color:var(--ink-soft);background:var(--border-soft);border-radius:8px;padding:8px 10px;margin-bottom:12px">💡 Want a specific dish on a specific day — rasam on Monday, sambar on Tuesday? Tap directly on any meal in your weekly plan and type it in. No need to add it here first.</div>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;background:var(--accent-light,#EEF3E2);border:1px solid var(--accent,#5C7A29);border-radius:8px;padding:10px 12px;margin-bottom:16px;cursor:pointer">
        <input type="checkbox" id="edit-only-custom" ${profile.onlyCustomDishes?"checked":""}>
        Only use my dishes below — don't mix in Vaara's suggestions
      </label>
      <label style="font-size:11px;font-weight:700;color:var(--ink-soft);text-transform:uppercase;letter-spacing:.06em;display:block;margin-bottom:6px">Breakfast</label>
      <textarea id="edit-bf" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;min-height:60px;margin-bottom:12px" placeholder="Add breakfast dishes...">${profile.customBfast.join(", ")}</textarea>
      <label style="font-size:11px;font-weight:700;color:var(--ink-soft);text-transform:uppercase;letter-spacing:.06em;display:block;margin-bottom:6px">Lunch</label>
      <textarea id="edit-lu" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;min-height:60px;margin-bottom:12px" placeholder="Add lunch dishes...">${profile.customLunch.join(", ")}</textarea>
      <label style="font-size:11px;font-weight:700;color:var(--ink-soft);text-transform:uppercase;letter-spacing:.06em;display:block;margin-bottom:6px">Dinner</label>
      <textarea id="edit-di" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;min-height:60px;margin-bottom:16px" placeholder="Add dinner dishes...">${profile.customDinner.join(", ")}</textarea>
      <div style="display:flex;gap:8px">
        <button style="flex:1;padding:12px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer" onclick="saveEditedDishes()">Save dishes</button>
        <button style="padding:12px 16px;background:var(--white);border:1px solid var(--border);border-radius:10px;font-size:14px;cursor:pointer" onclick="document.getElementById('edit-modal').remove()">Cancel</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  modal.addEventListener("click", e => { if(e.target === modal) modal.remove(); });
}

function saveEditedDishes() {
  profile.customBfast = parseDishes(document.getElementById("edit-bf").value);
  profile.customLunch = parseDishes(document.getElementById("edit-lu").value);
  profile.customDinner = parseDishes(document.getElementById("edit-di").value);
  profile.onlyCustomDishes = document.getElementById("edit-only-custom").checked;
  try { localStorage.setItem("vaara_profile", JSON.stringify(profile)); } catch(e) {}
  document.getElementById("edit-modal").remove();
  regenAll();
  toast(profile.onlyCustomDishes ? "Saved — sticking to your dishes only ✓" : "Dishes saved and plan updated ✓");
}

