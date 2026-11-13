// Vaara — state.js
// ═══════ PLAN PERSISTENCE ═══════
// Previously the plan lived only in the `plan` variable, in memory — every
// fresh page load (including just reopening the app hours later) wiped it
// and generatePlan() built a brand-new random week from scratch. That's the
// opposite of what a "weekly meal plan" should do: once someone's looked at
// it and made a mental note of what's for dinner Thursday, it must not
// change under them. Now the actual generated plan (not just the profile)
// is saved to localStorage and restored as-is, for as long as it's the same
// week — it only regenerates when there's genuinely no saved plan yet, or
// the person explicitly asks (regenAll/regenDay/changeWeek).
function savePlanState(){
  try {
    localStorage.setItem("vaara_plan_state", JSON.stringify({
      email: profile.email || "",
      startDate: startDate.toISOString(),
      plan: plan,
      weekNote: weekNote,
      nutritionVersion: NUTRITION_VERSION,
    }));
  } catch(e) {}
  try { syncPlanForReminders(); } catch(e) {}
}
// Returns true if a saved plan was found and restored — caller should skip
// generatePlan() in that case. Returns false if there's nothing saved (or
// it belongs to a different profile than the one currently loaded, or it's
// corrupted), meaning caller should generate fresh. The email check matters
// on a shared/reused browser: without it, restoring a different person's
// profile via Google sign-in could show them a leftover plan that isn't
// even theirs.
// Bump when the way protein/top-ups are worked out changes, so saved weeks
// are re-worked on load instead of showing numbers from the old rules.
const NUTRITION_VERSION = 2;
function planHasStaleTopUps(days){
  const allowSupp = profile && profile.proteinSupplements === "yes";
  return (days||[]).some(d => (d && d.proteinAddOns || []).some(a => {
    const cur = PROTEIN_ADDONS.find(x => x.name === a.name);
    return !cur || (cur.supplement && !allowSupp);
  }));
}
function loadPlanState(){
  try {
    const raw = localStorage.getItem("vaara_plan_state");
    if(!raw) return false;
    const saved = JSON.parse(raw);
    if(saved && Array.isArray(saved.plan) && saved.plan.length===7 && saved.startDate
       && (saved.email||"") === (profile.email||"")){
      // A week that has fully gone by is not restored: the app would otherwise open on
      // that old week (a September plan still showing in November). A fresh week is
      // planned instead, the same as for someone opening Vaara for the first time.
      const savedEnd = new Date(saved.startDate); savedEnd.setHours(0,0,0,0); savedEnd.setDate(savedEnd.getDate()+6);
      const today = new Date(); today.setHours(0,0,0,0);
      if(isNaN(savedEnd) || savedEnd < today) return false;
      startDate = new Date(saved.startDate);
      plan = saved.plan;
      weekNote = saved.weekNote || "";
      // A week saved before the 7 Oct protein fix still carried its old
      // top-ups (whey + "Paneer Cubes" every day). Re-work protein once with
      // the current rules; the dishes themselves are left exactly as they are.
      if(saved.nutritionVersion !== NUTRITION_VERSION || planHasStaleTopUps(plan)){
        plan.forEach(d => { if(d) deriveDayNutrition(d, plan); });
        savePlanState();
      }
      return true;
    }
  } catch(e) {}
  return false;
}
// Called on every app launch instead of calling generatePlan() directly —
// restores whatever plan was last generated/edited rather than randomizing
// a new one every time the app happens to reopen.
function initPlan(){
  if(loadPlanState()) return;
  generatePlan();
}

// ═══════ ADD TO HOME SCREEN ═══════
// Hypothesis being tested: Vaara doesn't feel like a "real app," so people
// don't reach for it in a moment of need. This does NOT wrap Vaara in a
// native shell — it tests the cheap version first: does deliberately
// prompting "Add to Home Screen" change return behaviour at all? If people
// who add it still don't come back, a native APK wouldn't have fixed that
// either, and this answers the question before spending real build time.
//
// Deliberately NOT shown on someone's very first-ever launch — only once
// they've come back at least once (see launchApp()'s call to
// trackInstallLaunch()), so the ask lands after they've already gotten
// some value, not before they've seen anything.
let deferredInstallPrompt = null;
let installBannerShownThisSession = false;

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); // stop Chrome's own mini-infobar; we show our own banner
  deferredInstallPrompt = e;
});

window.addEventListener("appinstalled", () => {
  try { localStorage.setItem("vaara_install_done", "true"); } catch(e){}
  trackEvent("install_app_installed");
  hideInstallBanner();
});

function isStandaloneDisplay(){
  try {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  } catch(e){ return false; }
}
function isIOSSafari(){
  try {
    const ua = navigator.userAgent || "";
    const isIOS = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    return isIOS && isSafari;
  } catch(e){ return false; }
}

// Called once per app launch (from launchApp()). Increments a launch
// counter and, from the SECOND launch onward, considers showing the
// install banner — never on the very first load.
function trackInstallLaunch(){
  const displayMode = isStandaloneDisplay() ? "standalone" : "browser";
  let launchCount = 1;
  try {
    launchCount = parseInt(localStorage.getItem("vaara_launch_count")||"0", 10) + 1;
    localStorage.setItem("vaara_launch_count", String(launchCount));
  } catch(e){}
  trackEvent("app_opened", { displayMode, launchCount });

  if(displayMode === "standalone") return; // already installed, nothing to prompt
  if(launchCount < 2) return; // don't show on the very first-ever load

  try {
    if(localStorage.getItem("vaara_install_done") === "true") return;
    const dismissedAt = localStorage.getItem("vaara_install_dismissed_at");
    if(dismissedAt && (Date.now() - parseInt(dismissedAt,10)) < 14*24*60*60*1000) return; // 14-day snooze
  } catch(e){}

  // Give the screen a moment to render before interrupting with a banner
  setTimeout(showInstallBannerIfDue, 2500);
}

function showInstallBannerIfDue(){
  if(installBannerShownThisSession) return;
  if(isStandaloneDisplay()) return;
  const canNativePrompt = !!deferredInstallPrompt;
  const iosFallback = isIOSSafari();
  if(!canNativePrompt && !iosFallback) return; // nothing we can offer on this browser

  installBannerShownThisSession = true;
  const sub = document.getElementById("install-banner-sub");
  const actionBtn = document.getElementById("install-banner-action");
  if(iosFallback && !canNativePrompt){
    sub.textContent = "Tap the Share icon, then \"Add to Home Screen.\"";
    actionBtn.textContent = "Got it";
  } else {
    sub.textContent = "One tap to open, no browser bar.";
    actionBtn.textContent = "Add";
  }
  document.getElementById("install-banner").style.display = "block";
  trackEvent("install_prompt_shown", { platform: iosFallback ? "ios_safari" : "other" });
}

function hideInstallBanner(){
  const el = document.getElementById("install-banner");
  if(el) el.style.display = "none";
}

function dismissInstallBanner(){
  try { localStorage.setItem("vaara_install_dismissed_at", String(Date.now())); } catch(e){}
  trackEvent("install_prompt_dismissed");
  hideInstallBanner();
}

async function handleInstallBannerAction(){
  if(deferredInstallPrompt){
    try {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      trackEvent("install_prompt_native_result", { outcome: choice && choice.outcome });
      deferredInstallPrompt = null;
    } catch(e){
      trackEvent("js_error", { message: "install prompt failed: " + String(e && e.message || e).slice(0,300) });
    }
  } else {
    // iOS fallback — there's no native prompt, so this is just acknowledging
    // the instructions shown above the button.
    trackEvent("install_prompt_ios_instructions_ack");
  }
  hideInstallBanner();
}

// ═══════ PAWAN'S DEFAULT PROFILE (pre-filled for your device) ═══════
const PAWAN_PROFILE = {
  name:"Pawan",
  city:"bangalore",
  diet:"eggetarian",
  cuisine:["tamil","south-indian","north-indian"],
  heaviness:"medium",
  meals:["breakfast","lunch","dinner"],
  proteinTarget:80,
  eggStyle:"omelette",
  eggCount:"3",
  customBfast:["Idli + Chutney","Dosa + Tiffin Sambar","Semiya Upma","Rava Upma","Bread + 3 Egg Omelette","Poha","Pongal + Chutney"],
  customLunch:["Vathal Kuzhambu + Rice + Bottle Gourd Poriyal","Mor Kuzhambu + Rice + Chow Chow Kootu","Drumstick Sambar + Rice + Kovakkai Poriyal","Pepper Rasam + Rice + Potato Fry","Curd Rice + Pickle","Lemon Rice + Raita","Egg Biryani + Raita"],
  customDinner:["Egg Curry + Chapati","Paneer Masala + Roti","Rajma + Rice","Channa Masala + Rice","Dal Tadka + Rice","Soya Chunks Curry + Roti","Palak Paneer + Roti"],
  avoid:["bitter gourd"],
};

// ═══════ HELPERS ═══════
// V02 (7 Oct 2026 audit): a very restrictive profile can leave a pool with no
// dish at all. pick() then returns null and generation crashed on null.name,
// producing no plan. NO_DISH is an empty placeholder: the meal is left blank
// (never filled with something that breaks the rules) and renderPlan explains it.
const NO_DISH={name:"",protein:"",proteinG:0,weight:1,none:true};
let planBlockers=[]; // meals that have no dish that fits the current settings
function pickDish(pool){ return pick(pool)||NO_DISH; }
// Dish-first protein: when the target is above what an ordinary Indian day
// gives, lean breakfast and dinner toward their higher-protein options (the
// lunch picker already did this), so the plan reaches the target with dishes
// before any top-up is considered. pressure 0 = pick freely, 1 = mild, 2 = strong.
function proteinPressure(){
  const t=getEffectiveProteinTarget();
  return t>=70?2:t>=56?1:0;
}
function breakfastAnchorG(b){
  if(!b||b.none) return 0;
  return b.protein==="eggs" ? parseInt(profile.eggCount||3)*6 : (b.proteinG||PROTEIN_EST[b.protein]||6);
}
function dinnerAnchorG(d){ return (!d||d.none)?0:(d.proteinG||PROTEIN_EST[d.protein]||8); }
function pickProteinAware(pool, used, gramsOf, pressure){
  const avail=(pool||[]).filter(x=>x&&!x.none&&!used.has(x.name));
  const cands=avail.length?avail:(pool||[]);
  if(!cands.length) return NO_DISH;
  if(pressure<=0||cands.length<3){
    let x,att=0; do{x=pickDish(pool);att++;}while(used.has(x.name)&&att<30); return x;
  }
  const scored=cands.map(x=>({x,g:gramsOf(x)})).sort((a,b)=>b.g-a.g);
  const slice=scored.slice(0,Math.max(1,Math.ceil(scored.length*(pressure>=2?0.45:0.7))));
  return slice[Math.floor(Math.random()*slice.length)].x;
}
function makeSnack(fruits){ return [pick(fruits),pick(getSnackPool())].filter(Boolean).join(" + "); }
function computePlanBlockers(bPool,lPool,dPool){
  const m=(profile&&profile.meals)||[];
  const out=[];
  if(m.includes("breakfast")&&!bPool.length) out.push("breakfast");
  if(m.includes("lunch")&&!lPool.length) out.push("lunch");
  if(m.includes("dinner")&&!dPool.length) out.push("dinner");
  return out;
}
const pick=a=>{
  if(!a||!a.length) return null;
  if(typeof a[0]==='string') return a[Math.floor(Math.random()*a.length)];
  const weighted=[];
  a.forEach(item=>{const w=item.weight||1;for(let i=0;i<w;i++)weighted.push(item);});
  const result=weighted[Math.floor(Math.random()*weighted.length)];
  // Always return the item itself (object for bfast/dinner, string via .name for lunch)
  return result;
};
function getNextMonday(){const n=new Date(),d=n.getDay(),diff=d===0?1:d===1?0:8-d,r=new Date(n);r.setDate(n.getDate()+diff);return r;}
function getWeekDates(){const days=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],res=[];for(let i=0;i<7;i++){const d=new Date(startDate);d.setDate(d.getDate()+i);res.push({day:days[d.getDay()],date:d.getDate(),month:months[d.getMonth()]});}return res;}
function toast(msg,duration=2500){const t=document.getElementById("toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),duration);}

