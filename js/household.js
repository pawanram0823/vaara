// Vaara — household.js
// ═══════ HOUSEHOLD LINKING — the network-effect UI ═══════
// A deliberate one-time setup, not a per-task field. Link once, and a
// household member's diet is known everywhere in the app from then on --
// starting with Share the Duties, without asking anyone to re-explain
// who's Jain or who's vegan every single time a task list gets made.
async function openHouseholdPanel(){
  if(!profile || !profile.email){
    toast("Sign in with Google first to link household members.");
    return;
  }
  const modal = document.createElement("div");
  modal.id = "household-modal";
  modal.style.cssText = "position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);z-index:999;display:flex;align-items:flex-end;justify-content:center";
  modal.innerHTML = `
    <div style="background:#fff;border-radius:20px 20px 0 0;padding:24px;width:100%;max-width:600px;max-height:80vh;overflow-y:auto">
      <div style="font-size:16px;font-weight:700;margin-bottom:4px">👪 Household</div>
      <div style="font-size:13px;color:var(--ink-soft);margin-bottom:16px">Link a family member once, and Vaara knows their diet automatically everywhere -- starting with Share the Duties.</div>
      <div id="household-linked-list" style="margin-bottom:16px">Loading…</div>
      <div style="border-top:1px solid var(--border);padding-top:14px">
        <label style="font-size:11px;font-weight:700;color:var(--ink-soft);text-transform:uppercase;letter-spacing:.06em;display:block;margin-bottom:6px">Invite someone</label>
        <div style="display:flex;gap:8px">
          <input type="email" id="household-invite-email" placeholder="their.email@gmail.com" style="flex:1;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit">
          <button onclick="sendHouseholdInvite()" style="background:var(--accent);color:#fff;border:none;padding:10px 16px;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer">Invite</button>
        </div>
        <div id="household-invite-result" style="margin-top:10px"></div>
      </div>
      <button style="width:100%;margin-top:18px;padding:10px;background:var(--white);border:1px solid var(--border);border-radius:10px;font-size:13px;cursor:pointer" onclick="document.getElementById('household-modal').remove()">Close</button>
    </div>`;
  document.body.appendChild(modal);
  modal.addEventListener("click", e => { if(e.target === modal) modal.remove(); });
  loadHouseholdLinkedList();
}

async function loadHouseholdLinkedList(){
  const el = document.getElementById("household-linked-list");
  if(!el) return;
  try {
    const listRes = await fetch("/.netlify/functions/household-link?action=list&email=" + encodeURIComponent(profile.email), { headers: authHeaders(profile.email) });
    const listData = await listRes.json();
    const linked = listData.linked || [];
    if(!linked.length){
      el.innerHTML = `<div style="font-size:12px;color:var(--ink-faint)">No one linked yet.</div>`;
      return;
    }
    const infoResults = await Promise.all(linked.map(email =>
      fetch("/.netlify/functions/household-link?action=info&forEmail=" + encodeURIComponent(email) + "&requestingEmail=" + encodeURIComponent(profile.email), { headers: authHeaders(profile.email) })
        .then(r => r.json()).catch(() => ({}))
    ));
    el.innerHTML = linked.map((email, i) => {
      const info = infoResults[i] || {};
      const displayName = info.name || email;
      const dietBadge = info.diet ? `<span style="font-size:11px;color:var(--accent);font-weight:600">${info.diet}</span>` : "";
      return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)">
        <span style="font-size:13px;color:var(--ink)">${displayName}</span>
        ${dietBadge}
      </div>`;
    }).join("");
  } catch(e) {
    el.innerHTML = `<div style="font-size:12px;color:var(--ink-faint)">Couldn't load linked members right now.</div>`;
  }
}

async function sendHouseholdInvite(){
  const emailInput = document.getElementById("household-invite-email");
  const resultEl = document.getElementById("household-invite-result");
  const toEmail = (emailInput.value || "").trim();
  if(!toEmail || !toEmail.includes("@")){
    toast("Enter a valid email first");
    return;
  }
  try {
    const res = await fetch("/.netlify/functions/household-link", {
      method: "POST",
      headers: authHeaders(profile.email, {"Content-Type": "application/json"}),
      body: JSON.stringify({ action: "invite", fromEmail: profile.email, toEmail })
    });
    const data = await res.json();
    if(!data.ok){
      if(resultEl) resultEl.innerHTML = `<div style="font-size:12px;color:#a35a3d">${data.error || "Couldn't send invite"}</div>`;
      return;
    }
    const acceptUrl = `${location.origin}${location.pathname}?acceptInvite=${encodeURIComponent(data.token)}`;
    const waMsg = `Hey! I'd like to link our Vaara accounts so meal planning knows your diet automatically. Tap this to accept: ${acceptUrl}`;
    if(resultEl){
      resultEl.innerHTML = `<div style="font-size:12px;color:var(--ink-soft);margin-bottom:6px">Invite created. Send it to them:</div>
        <a href="https://wa.me/?text=${encodeURIComponent(waMsg)}" target="_blank" style="display:block;text-align:center;background:#25D366;color:#fff;padding:9px;border-radius:8px;font-size:12px;font-weight:700;text-decoration:none">Send via WhatsApp</a>`;
    }
    emailInput.value = "";
    trackEvent("household_invite_sent");
  } catch(e) {
    if(resultEl) resultEl.innerHTML = `<div style="font-size:12px;color:#a35a3d">Something went wrong. Try again.</div>`;
  }
}

// Runs once on load: if opened with ?ownerdevice=1, marks THIS device
// (localStorage, not tied to any account or email) as Pawan's own testing
// device. From then on every event trackEvent() sends from this device
// carries ownerDevice:true, and stats.js/track.js exclude it from all
// counts -- regardless of whether the person is signed in, mid-guest-flow,
// or hasn't entered an email at all yet. This exists because the earlier
// OWNER_EMAILS exclusion only catches events that already have
// pawanram0823@gmail.com attached, but plan_generated (and most of the
// funnel) can fire before sign-in ever happens, so testing as a guest was
// silently counting as a real user despite that email-based filter.
// Visit the site once per device with ?ownerdevice=1 in the URL (bookmark
// it) to mark that device; it persists until the person clears site data.
function markThisDeviceAsOwnerIfRequested(){
  try {
    const params = new URLSearchParams(location.search);
    if(params.get("ownerdevice") === "1"){
      localStorage.setItem("vaara_owner_device", "1");
      toast("This device won't count in usage stats anymore");
    }
  } catch(e) { /* localStorage unavailable -- silently skip, not critical */ }
}

// Runs once on load: if this page was opened via an invite link
// (?acceptInvite=TOKEN), and the person is signed in, accept it
// automatically and confirm. If they're not signed in yet, the token
// stays in the URL and this same check runs again after sign-in
// completes, since profile.email won't be set until then.
async function checkForPendingInviteAccept(){
  const params = new URLSearchParams(location.search);
  const token = params.get("acceptInvite");
  if(!token || !profile || !profile.email) return;
  try {
    const res = await fetch("/.netlify/functions/household-link", {
      method: "POST",
      headers: authHeaders(profile.email, {"Content-Type": "application/json"}),
      body: JSON.stringify({ action: "accept", token, acceptingEmail: profile.email })
    });
    const data = await res.json();
    if(data.ok){
      toast(`Linked with ${data.linkedWith} ✓`);
      trackEvent("household_invite_accepted");
      // Clean the token out of the URL so re-loading the page doesn't
      // try to re-accept an already-used invite.
      params.delete("acceptInvite");
      const cleanUrl = location.pathname + (params.toString() ? "?" + params.toString() : "");
      history.replaceState({}, "", cleanUrl);
    }
  } catch(e) {}
}

// ═══════ HOUSEHOLD DIET ═══════
let householdDiets = ["vegetarian"];

const DIET_IDS = ["veg","egg","nonveg","vegan","jain"];
const DIET_MAP = {veg:"vegetarian", egg:"eggetarian", nonveg:"non-veg", vegan:"vegan", jain:"jain"};

// Rules the person switched off with Undo on the "Here's what I understood" card.
// Read again at save time (profile.js) so Undo really changes the plan.
let obRuleOff = new Set();

function hhCap(s){ s = String(s || "").replace(/-/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); }
function hhRow(kind, id, label, off){
  return `<div class="hh-row${off ? " off" : ""}" data-kind="${escapeHtml(kind)}" data-id="${escapeHtml(id)}">` +
    `<span class="hh-tick">${off ? "" : "&#10003;"}</span><span class="hh-label">${escapeHtml(label)}</span>` +
    `<button type="button" class="hh-undo" onclick="householdUndo(this)">${off ? "Add back" : "Undo"}</button></div>`;
}
// One tap undoes (or adds back) one line. Diet and cuisine do exactly what a manual click
// on the visible box or chip does, so the boxes below stay the single source of truth.
function householdUndo(btn){
  const row = btn.closest(".hh-row"); if(!row) return;
  const kind = row.dataset.kind, id = row.dataset.id, nowOff = !row.classList.contains("off");
  if(kind === "diet"){
    const chk = document.getElementById("diet-" + id);
    if(chk){ chk.checked = !nowOff; updateHouseholdDiet(); }
  } else if(kind === "cuisine"){
    const chip = document.querySelector(`#cuisine-chips .chip[data-val="${id}"]`);
    if(chip && chip.classList.contains("on") === nowOff) chip.click();
  } else if(kind === "avoid"){
    const avEl = document.getElementById("ob-av");
    if(avEl){
      const list = parseDishes(avEl.value).filter(x => x.toLowerCase() !== id.toLowerCase());
      if(!nowOff) list.push(id);
      avEl.value = list.join(", ");
    }
  } else if(kind === "meal"){
    // ticked = this meal is skipped (its card is off); Undo puts the meal back on
    const card = document.querySelector(`.meal-card[data-val="${id}"]`);
    if(card && card.classList.contains("on") !== nowOff) togMeal(card);
  } else if(kind === "rule"){
    if(nowOff) obRuleOff.add(id); else obRuleOff.delete(id);
  }
  row.classList.toggle("off", nowOff);
  row.querySelector(".hh-tick").innerHTML = nowOff ? "" : "&#10003;";
  btn.textContent = nowOff ? "Add back" : "Undo";
}

// Builds the card. `lines` is [{kind,id,label}], `missed` is phrases nothing recognised.
function householdCardHtml(lines, missed){
  const rows = lines.map(l => hhRow(l.kind, l.id, l.label, l.kind === "rule" && obRuleOff.has(l.id))).join("");
  const notes = (missed || []).filter(m => /^\(kept /.test(m)), real = (missed || []).filter(m => !/^\(kept /.test(m));
  const warn = (real.length
    ? `<div class="hh-warn">I didn't catch: <b>${real.map(m => escapeHtml('"' + m + '"')).join(", ")}</b>. Tell me the dish name and I'll add it.</div>` : "") +
    notes.map(n => `<div class="hh-warn">${escapeHtml(n.slice(1, -1).replace(/^kept (\w+) on: /, "I kept $1 on. "))}</div>`).join("");
  return `<div class="hh-card"><div class="hh-h">Here's what I understood</div>${rows}${warn}` +
    `<div class="hh-foot">Check the boxes below too. Edit your answer above to start again.</div></div>`;
}

// ═══════ HOUSEHOLD DESCRIPTION -- "let preferences reach past the rule
// book" (Julie Zhuo) -- pre-fills the diet checkboxes and cuisine chips
// from a free-text description, instead of making someone hunt through
// them manually. Never applies anything silently: diet is the single
// most safety-critical field in the whole app, so this only CHECKS the
// same visible boxes a person would click themselves -- they still see
// exactly what got selected and can correct it before finishing.
async function fillHouseholdFromDescription(){
  const textarea = document.getElementById("ob-household-description");
  const btn = document.getElementById("ob-household-fill-btn");
  const status = document.getElementById("ob-household-fill-status");
  const description = (textarea?.value || "").trim();
  if(!description){ toast("Describe your household first"); return; }

  obRuleOff = new Set();
  const originalBtnText = btn.textContent;
  btn.textContent = "Reading...";
  btn.disabled = true;
  if(status) status.style.display = "none";

  try {
    const res = await fetch("/.netlify/functions/parse-household", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ description })
    });
    const data = await res.json();

    if(data.diet && data.diet.length){
      data.diet.forEach(d => {
        const chk = document.getElementById("diet-"+d);
        if(chk) chk.checked = true;
      });
      updateHouseholdDiet(); // reuses the exact same logic a manual click would trigger
    }

    if(data.cuisine && data.cuisine.length){
      data.cuisine.forEach(c => {
        const chip = document.querySelector(`#cuisine-chips .chip[data-val="${c}"]`);
        if(chip && !chip.classList.contains("on")) chip.click(); // reuses selChip() exactly, no separate state logic
      });
    }

    // Allergy/avoid terms mentioned in the description (e.g. "avoid peanuts")
    // were previously parsed by the backend prompt but never asked for and
    // so silently dropped -- this is food-safety data, so merge it into the
    // same "Never eat" field a person would type into themselves (parsed at
    // save time by parseDishes()), deduped against anything already there,
    // and called out explicitly below so it's seen and can be corrected
    // before finishing, same as diet/cuisine.
    let avoidAdded = [];
    if(data.avoid && data.avoid.length){
      const avEl = document.getElementById("ob-av");
      if(avEl){
        const existing = parseDishes(avEl.value).map(s=>s.toLowerCase());
        avoidAdded = data.avoid.filter(a => !existing.includes(a.toLowerCase()));
        if(avoidAdded.length){
          avEl.value = [...parseDishes(avEl.value), ...avoidAdded].join(", ");
        }
      }
    }

    // A toast alone disappears in ~2.5s and is easy to miss entirely if you're
    // not looking right then -- this was the actual source of the "did it
    // even do anything?" confusion. The status line below stays on screen
    // until the person edits their description again, so there's always a
    // lasting, visible answer to that question, not just a message you had
    // to catch in time.
    const parsedRules = parseDailyRules(description);
    const lines = [];
    (data.diet || []).forEach(d => { if(DIET_MAP[d]) lines.push({ kind: "diet", id: d, label: hhCap(DIET_MAP[d]) }); });
    (data.cuisine || []).forEach(c => lines.push({ kind: "cuisine", id: c, label: hhCap(c) + " food" }));
    avoidAdded.forEach(a => lines.push({ kind: "avoid", id: a, label: "Never eat: " + a }));
    (parsedRules.entries || []).forEach(e => lines.push({ kind: "rule", id: e.id, label: e.label }));
    // Meals they don't want planned: turn the visible meal card off, but always leave at least one of
    // breakfast, lunch and dinner on, because the plan needs something to plan.
    const kept = [];
    parseSkippedMeals(description).forEach(m => {
      const card = document.querySelector(`.meal-card[data-val="${m}"]`);
      const othersOn = ["breakfast", "lunch", "dinner"].filter(x => x !== m && document.querySelector(`.meal-card[data-val="${x}"]`)?.classList.contains("on")).length;
      if(!card) return;
      if(!card.classList.contains("on")){ lines.push({ kind: "meal", id: m, label: "Not planning " + m }); return; }
      if(othersOn === 0){ kept.push(m); return; }
      togMeal(card);
      lines.push({ kind: "meal", id: m, label: "Not planning " + m });
    });
    const missed = (parsedRules.unrecognized || []).concat(kept.map(m => "(kept " + m + " on: Vaara needs at least one meal to plan)"));
    if(!lines.length){
      toast("Couldn't quite catch that — go ahead and select manually below");
      if(status){
        status.innerHTML = "";
        status.textContent = "⚠️ Couldn't quite catch that. Go ahead and tick diet/cuisine manually below" + (missed.length ? ". Not sure what to do with: " + missed.join(", ") : "");
        status.style.cssText = "display:block;font-size:12px;font-weight:600;margin-bottom:12px;padding:8px 10px;border-radius:8px;background:#FEF3C7;color:#92400E";
      }
    } else {
      toast("Here's what I understood — check it's right, then continue ✓");
      if(status){
        status.style.cssText = "display:block;margin-bottom:12px";
        status.innerHTML = householdCardHtml(lines, missed);
      }
    }
    trackEvent("household_description_parsed", { dietCount: (data.diet||[]).length, cuisineCount: (data.cuisine||[]).length, avoidCount: avoidAdded.length });
  } catch(e){
    toast("Couldn't reach the assistant — select manually below instead");
    if(status){
      status.textContent = "⚠️ Couldn't reach the assistant — select manually below instead";
      status.style.background = "#FEF3C7"; status.style.color = "#92400E";
      status.style.display = "block";
    }
  }

  btn.textContent = originalBtnText;
  btn.disabled = false;
}

// Fires on every keystroke, not just after clicking the button -- confirms
// in real time that typing is actually registering, since "I'm typing but
// not sure it's taking the info" was a real reported worry. Deliberately
// separate from the persistent post-click status line below the button,
// which confirms something different (that the AI read and applied it).
function updateHouseholdTypingIndicator(){
  const textarea = document.getElementById("ob-household-description");
  const indicator = document.getElementById("ob-household-typing-indicator");
  if(!textarea || !indicator) return;
  const len = textarea.value.length;
  indicator.textContent = len > 0 ? `${len} character${len === 1 ? "" : "s"}, tap the button below when ready` : "";
}

// Editing the description after a fill invalidates whatever was applied
// from the previous text, so the persistent status clears -- otherwise a
// stale "✓ Applied" could sit there describing a paragraph that no longer
// matches what's in the box.
function resetHouseholdFillStatus(){
  obRuleOff = new Set(); // the card is gone, so the Undo choices made on it go with it
  const status = document.getElementById("ob-household-fill-status");
  if(status) status.style.display = "none";
}

function updateHouseholdDiet() {
  householdDiets = [];
  DIET_IDS.forEach(id => {
    const chk = document.getElementById('diet-'+id);
    const label = document.getElementById('diet-'+id+'-label');
    if (chk && chk.checked) {
      householdDiets.push(DIET_MAP[id]);
      if (label) { label.style.borderColor='var(--accent)'; label.style.background='var(--accent-light)'; }
    } else {
      if (label) { label.style.borderColor='var(--border)'; label.style.background='var(--white)'; }
    }
  });
  if (!householdDiets.length) householdDiets = ["vegetarian"];
}

function getEffectiveDiet() {
  // Most permissive diet wins for pool building
  if (householdDiets.includes("non-veg")) return "non-veg";
  if (householdDiets.includes("eggetarian")) return "eggetarian";
  if (householdDiets.includes("vegetarian")) return "vegetarian";
  if (householdDiets.includes("vegan")) return "vegan";
  if (householdDiets.includes("jain")) return "jain";
  return "vegetarian";
}

// Health condition food rules
const HEALTH_RULES = {
  cholesterol: {avoid:["ghee","butter","cream","egg yolk","full fat","coconut oil"], prefer:["oats","beans","dal","fish","olive","nuts"]},
  diabetes: {avoid:["white rice","maida","sugar","potato","biryani","bhature"], prefer:["brown rice","ragi","millets","dal","vegetables","bitter gourd"]},
  bp: {avoid:["pickle","papad","salt","salty","sodium"], prefer:["banana","spinach","dal","oats","beetroot","drumstick"]},
  thyroid: {avoid:["soy","broccoli","cauliflower","cabbage","raw"], prefer:["fish","eggs","dairy","nuts","beans"]},
  ibs: {avoid:["spicy","heavy","fried","rajma","channa","maida"], prefer:["rice","moong","curd","banana","boiled","steamed"]},
  weightloss: {avoid:["biryani","bhature","paratha","fried","butter","ghee"], prefer:["salad","dal","chicken","fish","vegetables","oats"]},
};

function applyHealthFilter(pool, conditions) {
  if (!conditions || !conditions.length || conditions.includes("none")) return pool;
  let avoidWords = [];
  conditions.forEach(c => {
    if (HEALTH_RULES[c]) avoidWords = avoidWords.concat(HEALTH_RULES[c].avoid);
  });
  if (!avoidWords.length) return pool;
  return pool.filter(item => {
    const name = (typeof item === 'string' ? item : item.name || '').toLowerCase();
    return !avoidWords.some(w => name.includes(w));
  });
}

function getDietDot(dishName) {
  if (!dishName) return "";
  const d = dishName.toLowerCase();
  if (d.includes("chicken") || d.includes("mutton") || d.includes("fish") || 
      d.includes("prawn") || d.includes("meat") || d.includes("keema")) {
    return '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#EF4444;margin-left:5px;vertical-align:middle" title="Non-veg"></span>';
  }
  if (d.includes("egg") || d.includes("omelette") || d.includes("bhurji")) {
    return '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#F97316;margin-left:5px;vertical-align:middle" title="Egg"></span>';
  }
  return '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#22C55E;margin-left:5px;vertical-align:middle" title="Veg"></span>';
}

