// Vaara — profile.js
function finish(){
  const tncEl = document.getElementById("ob-tnc");
  // Email normally comes from the verified Google sign-in at the top of
  // onboarding — see handleGoogleCredential(). Guests skip that step
  // entirely (see continueAsGuestDirect() above), so finish() only enforces the
  // email requirement for the non-guest path; a guest profile is saved
  // with no email until they choose to sign in later.
  const emailVal = googleAuthEmail;
  if(!isGuestFlow && !emailVal){
    toast("Please sign in with Google first");
    document.getElementById("onboarding-form").style.display = "none";
    document.getElementById("auth-gate").style.display = "block";
    return;
  }
  if(tncEl && !tncEl.checked){
    tncEl.parentElement.style.borderColor = "#DC2626";
    tncEl.parentElement.style.background = "#FEF2F2";
    toast("Please check the box above to continue");
    tncEl.scrollIntoView({behavior:"smooth", block:"center"});
    return;
  }
  updateHouseholdDiet();
  // Fixed daily rules from the household box (see daily-rules.js). Read the box
  // at save time so they're kept even if the AI fill button was never tapped.
  const hhText = (document.getElementById("ob-household-description")||{}).value || "";
  const dailyRules = hhText.trim() ? parseDailyRules(hhText, typeof obRuleOff !== "undefined" ? Array.from(obRuleOff) : []) : ((profile && profile.dailyRules) || null);
  profile={
    dailyRules: dailyRules,
    name:document.getElementById("ob-name").value.trim()||"Friend",
    email:emailVal||"",
    isGuest:!emailVal,
    phone:(document.getElementById("ob-phone")||{}).value?.trim()||"",
    city:obState.city||"bangalore",
    diet:getEffectiveDiet(),
    householdDiets:[...householdDiets],
    healthConditions:obState.health||[],
    cuisine:obState.cuisine.length?obState.cuisine:inferCuisineFromCity(obState.city),
    heaviness:obState.heaviness||"medium",
    dinnerCarb:obState.dinnerCarb||"either",
    staple:obState.staple||"both",
    stapleLunch:obState.stapleLunch||"both",
    stapleDinner:obState.stapleDinner||"both",
    leftoverAware:obState.leftoverAware||"off",
    pantryStockup:obState.pantryStockup||"no",
    batterPrep:obState.batterPrep||"no",
    soloQuickMode:obState.soloQuickMode||"no",
    meals:obState.meals.length?obState.meals:["breakfast","lunch","dinner"],
    // No default (Pawan, 7 Oct 2026): only a target someone actually chose.
    proteinTarget: obState.proteinSet ? (parseInt(document.getElementById("protein-range").value)||null) : (isEditingSettings ? (profile.proteinTarget||null) : null),
    proteinTargetChosen: obState.proteinSet ? true : !!(isEditingSettings && profile.proteinTargetChosen),
    proteinSupplements:obState.proteinSupplements==="yes"?"yes":"no",
    family:Object.assign({}, obState.family||{}),
    eggStyle:obState.eggStyle||"any",
    eggCount:obState.eggCount||"3",
    servings:parseInt(obState.servings)||4,
    // Real bug found 2026-09-29 (live audit, item 8): continueFromStep0()
    // calls finish() directly for every first-time visitor (guest or
    // signed-in) -- steps 1-4 (health conditions, cuisine, protein target,
    // staples) only run when isEditingSettings is true, i.e. only on a
    // later ⚙️ Settings edit. So "Takes 2 minutes" was true of a form nobody
    // actually filled: cuisine defaulted from city, protein target stayed at
    // the slider's untouched HTML default, health conditions were never
    // asked. Recording that here lets the plan screen say so honestly
    // instead of presenting a generic, unasked-for plan as a personalized
    // one -- see the defaults-banner shown in launchApp().
    usedOnboardingDefaults:!isEditingSettings,
    customBfast:parseDishes(document.getElementById("ob-bf").value),
    customLunch:parseDishes(document.getElementById("ob-lu").value),
    customDinner:parseDishes(document.getElementById("ob-di").value),
    avoid:parseDishes(document.getElementById("ob-av").value),
    selfReportedRegion:obState.selfReportedRegion||null,
    tncConsent:{
      accepted:true,
      timestamp:new Date().toISOString(),
      userAgent:navigator.userAgent,
      platform:navigator.platform||"",
      language:navigator.language||"",
      screen:screen.width+"x"+screen.height,
    },
  };
  // Save to localStorage so user never has to enter again — same browser
  let saveVerified = false;
  try {
    localStorage.setItem("vaara_profile", JSON.stringify(profile));
    // Read it back immediately — some browsers (private/incognito mode,
    // storage disabled, quota issues) silently accept the write but don't
    // actually persist it. Catching that here means we can tell the person
    // instead of quietly losing their data with zero warning.
    const verify = localStorage.getItem("vaara_profile");
    saveVerified = !!(verify && JSON.parse(verify) && JSON.parse(verify).diet);
  } catch(e) { saveVerified = false; }
  if(!saveVerified){
    // This was previously silent to the funnel data — someone in this exact
    // state completes onboarding, gets a browser alert, and then vanishes
    // from every future event because there's no local profile to reopen
    // the app with. Logging it here turns a guess into a checkable number.
    trackEvent("onboarding_storage_failed", { hasEmail: !!profile.email });
    alert("⚠️ Your browser isn't saving data — this can happen in private/incognito mode, or if storage is disabled. Your plan will work for this session, but WILL NOT be saved when you close the app. Please open Vaara in a normal (non-private) browser tab, or add your email now so at least a server backup exists.");
  }
  // Save keyed by name too, so a DIFFERENT person on this SAME device/browser
  // (family sharing a phone, or testing multiple personas) can restore their
  // own full profile just by typing their name again — see checkNamedDishHistory.
  saveNamedProfile(profile);
  // Save to server too, keyed by email, so a NEW device/browser can restore
  // via email instead of retyping everything. Guests have no email yet, so
  // there's nothing to key this by — skip the call entirely rather than
  // firing a request with an empty key. Fire-and-forget otherwise — never
  // blocks the UI.
  if(profile.email){
    try {
      fetch("/.netlify/functions/profile", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({ email: profile.email, profile: profile }),
      }).catch(()=>{});
    } catch(e) {}
  }
  // Funnel: onboarding completed / trial started
  trackEvent(isGuestFlow ? "guest_onboarding_completed" : "signup", { tncConsent: profile.tncConsent, email: profile.email, phone: profile.phone });
  // finish() always means the profile just changed (first signup OR a
  // settings edit) — always regenerate the plan to match, rather than
  // letting launchApp()/initPlan() reuse whatever was saved before. This
  // also re-saves plan state immediately, so the reload-preserves-your-plan
  // behavior picks up this fresh plan, not the pre-edit one.
  generatePlan();
  launchApp();
  toast(isGuestFlow ? "Here's your plan — sign in anytime to save it across devices ✓" : "Saved — you can always change this via ⚙️ Settings ✓");
}

const CUISINE_LABEL={kerala:"Kerala",tamil:"Tamil",karnataka:"Karnataka",andhra:"Andhra/Telangana","north-indian":"North Indian",maharashtrian:"Maharashtrian",gujarati:"Gujarati",bengali:"Bengali",continental:"Experimental",goan:"Goan",northeast:"North East",coorgi:"Coorgi",mangalorean:"Mangalorean"};

// Real bug found 2026-09-29 (live audit, item 8), continued from
// usedOnboardingDefaults in finish(): shows/hides the plan-screen banner
// that says plainly this plan was built from defaults, not preferences the
// person actually gave, and offers a one-tap way to fix that (editSettings()
// re-opens the exact same steps 1-4 that were skipped, pre-filled). A
// per-browser dismissal (not per-plan) so it doesn't reappear every reload
// once someone's already seen and dismissed it once.
function showDefaultsBannerIfNeeded(){
  const banner=document.getElementById("defaults-banner");
  if(!banner)return;
  let dismissed=false;
  try{dismissed=localStorage.getItem("vaara_defaults_banner_dismissed")==="1";}catch(e){}
  if(!profile.usedOnboardingDefaults||dismissed){banner.style.display="none";return;}
  const cuisineList=(profile.cuisine||[]).map(c=>CUISINE_LABEL[c]||c).join(", ");
  const cuisineText=cuisineList?`${cuisineList} cuisine (guessed from your city)`:"a cuisine guessed from your city";
  const textEl=document.getElementById("defaults-banner-text");
  // Fix list item 2: this used to show the raw household target (e.g. 80g)
  // while every day card shows the SAME number scaled down to only the
  // meals actually being planned (e.g. 76g with no snack meal) -- two
  // different numbers presented as the same "protein target", which read
  // as a bug rather than a real difference. Show the number the cards
  // actually use, and explain the gap rather than hiding it.
  const effectiveTarget = getEffectiveProteinTarget();
  const rawTarget = profile.proteinTarget||0;
  const targetText = !rawTarget ? "no protein target yet" : effectiveTarget===rawTarget
    ? `${rawTarget}g/day protein target`
    : `${effectiveTarget}g/day protein target for your planned meals (from your ${rawTarget}g/day overall goal)`;
  if(textEl) textEl.textContent=`This first plan used defaults, not your actual preferences: ${cuisineText}, ${targetText}, no health conditions considered.`;
  banner.style.display="block";
}
function dismissDefaultsBanner(){
  try{localStorage.setItem("vaara_defaults_banner_dismissed","1");}catch(e){}
  const banner=document.getElementById("defaults-banner");
  if(banner)banner.style.display="none";
}

function launchApp(){
  document.getElementById("onboarding").style.display="none";
  document.getElementById("app").style.display="block";
  document.getElementById("user-greet").textContent=profile.name+" · ⚙️ Settings";
  showDefaultsBannerIfNeeded();
  renderTrialStatus();

  // Existing users who onboarded before email capture existed never have profile.email set.
  // This is a hard block, by design: no dismiss, no skip. It only shows once per user,
  // permanently, until they submit a valid email.
  // Guests are the deliberate exception: they chose "see a plan first, no sign-in" on
  // purpose, and already have a real no-account fallback — the 🔗 Save button above
  // generates a restore link with their whole profile encoded in it, no email required.
  // Re-blocking them here with the same modal legacy users get would just be forcing
  // the sign-up step right back in front of them a few seconds after they skipped it.
  const modal = document.getElementById("secure-email-modal");
  if(modal){
    modal.style.display = (profile.email || profile.isGuest) ? "none" : "flex";
  }
  const guestNudge = document.getElementById("guest-signin-nudge");
  if(guestNudge){
    guestNudge.style.display = profile.isGuest ? "inline-block" : "none";
  }
  checkForPendingInviteAccept();
  markThisDeviceAsOwnerIfRequested();
  loadCookDetails();

  // US-specific UI customization
  if(isUS()){
    // Switch cook tab to Batch Cook
    const cookTab = document.getElementById("cook-tab");
    if(cookTab) cookTab.textContent="Batch Cook";
    document.getElementById("cook-india").style.display="none";
    document.getElementById("cook-us").style.display="block";
    // Update surprise me placeholder
    const sp = document.getElementById("surprise-prompt");
    if(sp) sp.placeholder="e.g. chicken breast and sweet potato...";
    // Show US-specific occasion chips
    document.querySelectorAll(".us-only").forEach(el=>el.style.display="");
  } else {
    const cookTab = document.getElementById("cook-tab");
    if(cookTab) cookTab.textContent="Send to Cook";
    document.getElementById("cook-india").style.display="block";
    document.getElementById("cook-us").style.display="none";
    const sp = document.getElementById("surprise-prompt");
    if(sp) sp.placeholder="e.g. soya chunks and spinach...";
    document.querySelectorAll(".us-only").forEach(el=>el.style.display="none");
  }

  initPlan();renderPlan();renderShopping();renderCook();renderLF();
  trackInstallLaunch();
  // Opens Send to Cook when the app was opened by tapping the reminder.
  handleOpenParam();
}

// Before 7 Oct 2026 everyone who skipped the settings steps silently got
// 80g. That number was never chosen, so it is cleared and the plan asks.
function migrateProteinTarget(p){
  if(p && p.usedOnboardingDefaults && !p.proteinTargetChosen && p.proteinTarget===80) p.proteinTarget=null;
  return p;
}
function loadSavedProfile(){
  try {
    const saved = localStorage.getItem("vaara_profile");
    if(saved){
      profile = migrateProteinTarget(JSON.parse(saved));
      launchApp();
      return true;
    }
  } catch(e) {}
  return false;
}

// ═══════ PLAN GENERATION ═══════
