// Vaara — onboarding.js
// ═══════ ONBOARDING ═══════
function updateProteinSlider(val){
  document.getElementById('protein-val').textContent = val+'g';
  const slider = document.getElementById('protein-range');
  const min = parseInt(slider.min), max = parseInt(slider.max);
  const pct = ((val - min) / (max - min)) * 100;
  slider.style.setProperty('--range-progress', pct + '%');
}
function selfReportRegion(val){ obState.selfReportedRegion = val; }

// ═══════ HOW MUCH PROTEIN: family calculator (no weights) ═══════
// ICMR-NIN 2020 RDA (Table 2a), g/day at the reference body weight for each
// group. Teen and child bands average the boys/girls or age rows they span.
// The plan's target is per adult plate: children eat smaller portions of the
// same food, so the household total is shown for understanding, and the
// target is the average adult/teen need (the people eating full plates).
const FAMILY_PROTEIN_GROUPS = [
  // Adults (13 and over, including grandparents): ICMR-NIN 2020 gives 45.7g
  // for a woman and 54.0g for a man at reference weights -> ~50g per adult.
  {key:"adults", label:"Adults (13 and over)", g:50, adult:true},
  // Children under 13: ICMR 12.5g (1-3y) to ~32g (10-12y) -> ~20g on average.
  {key:"children", label:"Children (under 13)", g:20},
];
function familyCounts(){ obState.family = obState.family || {}; return obState.family; }
function renderFamilyProtein(){
  const box=document.getElementById("family-protein");
  if(!box) return;
  const f=familyCounts();
  box.innerHTML=FAMILY_PROTEIN_GROUPS.map(gp=>`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      <span>${gp.label}</span>
      <span style="display:flex;align-items:center;gap:6px">
        <button type="button" class="ic tap" aria-label="One fewer: ${gp.label}" onclick="changeFamily('${gp.key}',-1)">−</button>
        <span style="min-width:18px;text-align:center;font-weight:700" id="fam-${gp.key}">${f[gp.key]||0}</span>
        <button type="button" class="ic tap" aria-label="One more: ${gp.label}" onclick="changeFamily('${gp.key}',1)">+</button>
      </span></div>`).join("");
  updateFamilyProteinResult();
}
function changeFamily(key,delta){
  const f=familyCounts();
  f[key]=Math.max(0,Math.min(12,(f[key]||0)+delta));
  const el=document.getElementById("fam-"+key); if(el) el.textContent=f[key];
  updateFamilyProteinResult();
}
function familyProteinSummary(f){
  f=f||{};
  let total=0, people=0, fullPlates=0, fullG=0, maxG=0;
  FAMILY_PROTEIN_GROUPS.forEach(gp=>{
    const n=f[gp.key]||0;
    total+=n*gp.g; people+=n;
    if(n&&gp.g>maxG) maxG=gp.g;
    if(gp.adult){ fullPlates+=n; fullG+=n*gp.g; }
  });
  const perAdult = fullPlates ? Math.round(fullG/fullPlates) : maxG;
  return {total, people, perAdult};
}
function updateFamilyProteinResult(){
  const out=document.getElementById("family-protein-result");
  const btn=document.getElementById("family-protein-use");
  const r=familyProteinSummary(familyCounts());
  if(!out) return;
  if(!r.people){ out.textContent=""; if(btn) btn.style.display="none"; return; }
  out.innerHTML=`Your family needs about <b>${r.total}g</b> of protein a day. We'll plan about <b>${r.perAdult}g</b> for each adult plate; children's smaller portions cover their share.`;
  if(btn){ btn.style.display="inline-block"; btn.textContent=`Use ${r.perAdult}g per adult`; }
}
function showProteinUnset(){
  obState.proteinSet=false;
  const v=document.getElementById("protein-val"); if(v) v.textContent="Not set";
  const slider=document.getElementById("protein-range"); if(slider) slider.style.setProperty('--range-progress','0%');
}
function setProteinTarget(g){
  const slider=document.getElementById("protein-range");
  if(!slider) return;
  obState.proteinSet=true;
  const v=Math.max(parseInt(slider.min),Math.min(parseInt(slider.max),Math.round(g)));
  slider.value=v; updateProteinSlider(v);
}
// From the plan screen straight to the protein step of settings.
let proteinQuickEdit=false;
function openProteinStep(){
  editSettings();
  proteinQuickEdit=true;
  document.querySelectorAll(".ob-step").forEach(s=>s.classList.toggle("active", s.id==="s2"));
  const g=document.getElementById("protein-guide"); if(g) setTimeout(()=>g.scrollIntoView({block:"start"}),50);
}
// Opened from the plan's "Set your protein target" card: save just the
// target (and who eats at home) and go back to the same plan. Dishes stay as
// they are; only the protein numbers and food top-ups are worked out again.
function saveProteinQuick(){
  if(!proteinQuickEdit) return false;
  proteinQuickEdit=false;
  const slider=document.getElementById("protein-range");
  profile.proteinTarget=parseInt(slider&&slider.value)||null;
  profile.proteinTargetChosen=true;
  profile.family=Object.assign({}, obState.family||{});
  if(obState.servings) profile.servings=obState.servings;
  try{ localStorage.setItem("vaara_profile", JSON.stringify(profile)); }catch(e){}
  (plan||[]).forEach(d=>{ if(d) deriveDayNutrition(d, plan); });
  try{ savePlanState(); }catch(e){}
  isEditingSettings=false;
  launchApp();
  try{ renderPlan(); renderShopping(); }catch(e){}
  toast(`Protein target set to ${profile.proteinTarget}g per adult`);
  return true;
}
function useFamilyProtein(){
  const r=familyProteinSummary(familyCounts());
  if(!r.people) return;
  setProteinTarget(r.perAdult);
  // the same headcount is how many people the plan cooks for
  obState.servings=r.people;
  const sv=document.getElementById("servings-input"); if(sv) sv.value=r.people;
  if(saveProteinQuick()) return;
  toast(`Target set to ${r.perAdult}g per adult, cooking for ${r.people}`);
}
// Weight is used only for this one calculation: never stored in obState,
// the profile, localStorage, or any event. The field is cleared after use.
function calcProteinFromWeight(v){
  const kg=parseFloat(v);
  const out=document.getElementById("protein-weight-out");
  const btn=document.getElementById("protein-weight-use");
  if(!out) return;
  if(!(kg>=20&&kg<=200)){ out.textContent=""; if(btn) btn.style.display="none"; return; }
  const g=Math.round(kg*0.83);
  out.textContent=`≈ ${g}g a day`;
  if(btn){ btn.style.display="inline-block"; btn.dataset.g=g; }
}
function useProteinFromWeight(){
  const btn=document.getElementById("protein-weight-use");
  const g=parseInt(btn&&btn.dataset.g);
  if(g) setProteinTarget(g);
  const inp=document.getElementById("protein-weight-calc"); if(inp) inp.value="";
  const out=document.getElementById("protein-weight-out"); if(out) out.textContent=g?`Target set to ${g}g`:"";
  if(btn){ btn.style.display="none"; delete btn.dataset.g; }
  if(g) saveProteinQuick();
}

function showCityOtherInput(){
  const row = document.getElementById("city-other-row");
  if(row) row.style.display = "block";
  const input = document.getElementById("city-other-input");
  if(input) input.focus();
}
function hideCityOtherInput(){
  const row = document.getElementById("city-other-row");
  if(row) row.style.display = "none";
}
function selChip(el,key,multi=false){
  if(!multi){
    el.closest(".chips").querySelectorAll(".chip").forEach(c=>c.classList.remove("on"));
    el.classList.add("on");obState[key]=el.dataset.val;
    if(key==="city") updateTrialBannerPricing(el.dataset.val==="us");
  } else {
    el.classList.toggle("on");
    obState[key]=[...el.closest(".chips").querySelectorAll(".chip.on")].map(c=>c.dataset.val);
  }
}
function togMeal(el){
  el.classList.toggle("on");
  obState.meals=[...document.querySelectorAll(".meal-card.on")].map(m=>m.dataset.val);
}
function eggDiets(){return["eggetarian","non-veg"].includes(obState.diet);}
// Step 0's Continue button calls this instead of goNext(0) directly. Two
// different people can be looking at the exact same screen here:
// - A genuinely new signup only ever sees this one screen — hitting
//   Continue should build their plan immediately, using the defaults
//   already baked into finish() for everything else (cuisine, heaviness,
//   staple, etc.) rather than making them click through 4 more screens.
// - Someone who tapped Settings to edit their preferences (isEditingSettings
//   is true — see editSettings()) still gets the full step1→2→3→4 walk,
//   unchanged from before.
function continueFromStep0(){
  const tncEl = document.getElementById("ob-tnc");
  if(tncEl && !tncEl.checked){
    tncEl.parentElement.style.borderColor = "#DC2626";
    tncEl.parentElement.style.background = "#FEF2F2";
    toast("Please check the box above to continue");
    tncEl.scrollIntoView({behavior:"smooth", block:"center"});
    return;
  }
  if(isEditingSettings){
    goNext(0);
  } else {
    finish();
  }
}
function goNext(step){
  if(step===2 && !obState.proteinSet){
    toast("Set a protein target first: use the family calculator or the slider");
    const g=document.getElementById("protein-guide"); if(g) g.scrollIntoView({behavior:"smooth",block:"start"});
    return;
  }
  if(step===2 && proteinQuickEdit && saveProteinQuick()) return;
  try {
    // Show/hide egg prefs on step 2 based on diet
    if(step===1){
      const ep=document.getElementById("egg-prefs");
      const hasEggs=eggDiets();
      if(ep) ep.style.display=hasEggs?"block":"none";
      const title=document.querySelector("#s2 .step-title");
      if(title) title.textContent=hasEggs?"Protein & egg preferences":"Protein preferences";
    }
    const curr=document.getElementById(`s${step}`);
    const next=document.getElementById(`s${step+1}`);
    const dot=document.getElementById(`pd${step+1}`);
    if(curr) curr.classList.remove("active");
    if(next) next.classList.add("active");
    if(dot) dot.classList.add("done");
    trackEvent("onboarding_step_seen", { step: step+1, via: "settings_edit" });
  } catch(e) {
    console.error("goNext error:", e);
    trackEvent("js_error", { message: "goNext failed: " + String(e && e.message || e).slice(0,300), screen: `onboarding_s${step}` });
    // Force move forward anyway
    const curr=document.getElementById(`s${step}`);
    const next=document.getElementById(`s${step+1}`);
    if(curr) curr.classList.remove("active");
    if(next) next.classList.add("active");
  }
}
function goBack(step){
  document.getElementById(`s${step}`).classList.remove("active");
  document.getElementById(`s${step-1}`).classList.add("active");
  // Push a new state so the browser back button stays in our control
  history.pushState({obStep:step-1},"","");
}

// Intercept browser back button during onboarding, AND in the main app.
window.addEventListener("popstate", function(e){
  const onboarding = document.getElementById("onboarding");
  if(onboarding && onboarding.style.display !== "none"){
    // Find the currently active step
    const steps = document.querySelectorAll(".ob-step");
    let activeStep = 0;
    steps.forEach((s,i) => { if(s.classList.contains("active")) activeStep = i; });
    if(activeStep > 0){
      // Go back one step instead of leaving the page
      document.getElementById(`s${activeStep}`).classList.remove("active");
      document.getElementById(`s${activeStep-1}`).classList.add("active");
      history.pushState({obStep:activeStep-1},"","");
    }
    // If already on step 0, let the browser do its thing
    return;
  }
  // Main app: if we're on any tab other than Plan, treat back as "return to
  // Plan" instead of exiting the installed app — this is what was making the
  // plan seem to "disappear": there was nothing in history to go back TO, so
  // Android just closed the PWA. _skipHistory=true because we're already
  // inside a popstate handler — pushing another entry here would break the
  // very back button we're trying to fix.
  const order=["plan","camera","shopping","cook","tiffin","leftovers","occasions","subscribe"];
  const activeIdx = Array.from(document.querySelectorAll(".tab")).findIndex(t=>t.classList.contains("on"));
  const activeName = order[activeIdx] || "plan";
  if(activeName !== "plan"){
    switchTab("plan", true);
  }
});
function parseDishes(txt){return txt?txt.split(/[\n,]+/).map(s=>s.trim()).filter(Boolean):[];}

// ═══════ GUEST FLOW ═══════
// Before this existed, EVERY first-time visitor hit Google sign-in before
// seeing a single day of a plan — commitment asked before any value shown.
// That's the opposite of how Weedu (WhatsApp) works: message the number,
// start seeing value immediately. This doesn't turn Vaara into WhatsApp,
// but it removes the one step in the funnel that was genuinely optional:
// nothing about generating a real plan actually requires an email. The
// account only matters once someone wants to keep the plan across a
// browser restart on a NEW device, or wants cross-device restore — both
// deferred to the moment they actually need them, via the in-app "Save
// your plan" prompt in launchApp(), not demanded up front.
let isGuestFlow = false;
