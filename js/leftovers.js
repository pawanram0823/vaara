// Vaara — leftovers.js
// ═══════ LEFTOVERS ═══════
function renderLF(q=""){
  // Apply diet filter first so vegetarians never see egg/meat dishes in Leftovers.
  // LEFTOVERS use {d} for dish name, not {name}, so we pass adapted objects into
  // dietFilter and then map back.
  const dietOk = dietFilter(LEFTOVERS.map(l=>({...l, name:l.d+' '+l.i+' '+(l.p||'')})), profile.diet || "eggetarian");
  const dietKeys = new Set(dietOk.map(l=>l.d));
  // Avoid/allergy safety: this never checked the saved avoid list before,
  // so Leftovers showed ideas like "Paneer Bhurji" or "Lemon Rice" (which
  // uses peanuts) regardless of what was saved. Check the dish name,
  // ingredient tag, protein tag AND method text, since the allergen can be
  // mentioned only in the cooking method (e.g. peanuts in Lemon Rice's
  // tempering). Fix list item 1 (Leftovers tab).
  const safeLeftovers = LEFTOVERS.filter(l=>dietKeys.has(l.d) && isAllowed(l.d, [l.i,l.p,l.m].filter(Boolean).join(" ")));
  const filtered=q?safeLeftovers.filter(l=>l.i.includes(q.toLowerCase())||l.d.toLowerCase().includes(q.toLowerCase())):safeLeftovers;
  if(!filtered.length){document.getElementById("lf-cards").innerHTML=`<div class="empty"><svg width="56" height="56" viewBox="0 0 64 64" style="margin-bottom:8px"><ellipse cx="32" cy="34" rx="22" ry="7" fill="none" stroke="var(--ink-faint)" stroke-width="2"/><ellipse cx="32" cy="34" rx="12" ry="4" fill="none" stroke="var(--ink-faint)" stroke-width="1.5"/></svg><p>No ideas for that yet.<br>Try: rice, dal, egg, paneer, potato, chow chow, lauki, brinjal...</p></div>`;return;}
  document.getElementById("lf-cards").innerHTML=filtered.map(l=>`
    <div class="lc">
      <div class="lc-ing">${l.i}</div>
      <div class="lc-dish">${l.d} <span class="tap tap-text" onclick="openVideo('${l.d}','default')" style="font-size:10px;color:var(--mustard,#D9A404);cursor:pointer;font-weight:700">🎥 Need a video?</span></div>
      <div class="lc-meth">${l.m}</div>
      ${l.p?`<span class="lc-protein">~${l.pg}g protein · ${l.p}</span>`:""}
    </div>`).join("");
}
function filterLF(){renderLF(document.getElementById("lf-input").value);}

// ═══════ ACTIONS ═══════
function regenAll(){generatePlan();renderPlan();renderShopping();renderCook();}
// The big Generate button used to replace the whole week in one tap with no way back. Ask first.
function confirmRegenAll(){
  if(showPaywall('generating new plans')) return;
  if(!confirm("Replace this week's plan with a new one? You can't undo this.")) return;
  regenAll();
}
