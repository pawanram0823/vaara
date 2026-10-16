// Vaara — settings.js
function editSettings(){
  // Go back to onboarding to change settings WITHOUT clearing saved data
  isEditingSettings = true;
  const progDots = document.getElementById("ob-progress-dots");
  if(progDots) progDots.style.display = "flex";
  // Pre-fill form fields with current profile values
  const tncEl = document.getElementById("ob-tnc");
  if(tncEl && profile.tncConsent && profile.tncConsent.accepted) tncEl.checked = true;
  const nameEl = document.getElementById("ob-name");
  if(nameEl) nameEl.value = profile.name || "";
  const bfEl = document.getElementById("ob-bf");
  if(bfEl) bfEl.value = (profile.customBfast||[]).join(", ");
  const luEl = document.getElementById("ob-lu");
  if(luEl) luEl.value = (profile.customLunch||[]).join(", ");
  const diEl = document.getElementById("ob-di");
  if(diEl) diEl.value = (profile.customDinner||[]).join(", ");
  const avEl = document.getElementById("ob-av");
  if(avEl) avEl.value = (profile.avoid||[]).join(", ");
  // Restore diet checkboxes
  ["diet-veg","diet-egg","diet-nonveg","diet-vegan","diet-jain"].forEach(function(id){
    var el=document.getElementById(id);
    if(el) el.checked=false;
    var label=document.getElementById(id+"-label");
    if(label){label.style.borderColor="var(--border)";label.style.background="var(--white)";}
  });
  (profile.householdDiets||[profile.diet]).forEach(function(d){
    var map={vegetarian:"diet-veg",eggetarian:"diet-egg","non-veg":"diet-nonveg",vegan:"diet-vegan",jain:"diet-jain"};
    var id=map[d];
    if(id){
      var el=document.getElementById(id);
      if(el) el.checked=true;
      var label=document.getElementById(id+"-label");
      if(label){label.style.borderColor="var(--accent)";label.style.background="var(--accent-light)";}
    }
  });
  document.querySelectorAll(".ob-step").forEach(function(s,i){s.classList.toggle("active",i===0);});
  document.querySelectorAll(".prog-dot").forEach(function(d,i){d.classList.toggle("done",i===0);});
  // Restore staple choice — was previously silently reset to default on every edit
  obState.stapleLunch = profile.stapleLunch || profile.staple || "both";
  document.querySelectorAll("#staple-lunch-chips .chip").forEach(function(c){
    c.classList.toggle("on", c.dataset.val === obState.stapleLunch);
  });
  obState.stapleDinner = profile.stapleDinner || profile.staple || "both";
  document.querySelectorAll("#staple-dinner-chips .chip").forEach(function(c){
    c.classList.toggle("on", c.dataset.val === obState.stapleDinner);
  });
  // Restore the saved protein target (was left at whatever the slider held,
  // so after a reload, editing settings quietly reset the target to 80g)
  if(profile.proteinTarget) setProteinTarget(profile.proteinTarget); else showProteinUnset();
  // Restore who eats at home (counts only, never weights)
  obState.family = Object.assign({}, profile.family||{});
  renderFamilyProtein();
  // Restore the protein powder choice (default: food only)
  obState.proteinSupplements = profile.proteinSupplements==="yes" ? "yes" : "no";
  document.querySelectorAll("#supp-chips .chip").forEach(function(c){
    c.classList.toggle("on", c.dataset.val === obState.proteinSupplements);
  });
  // Restore servings — open-ended field, just needs its value set directly
  obState.servings = profile.servings || 4;
  var servingsEl = document.getElementById("servings-input");
  if(servingsEl) servingsEl.value = obState.servings;
  // Restore city — select matching chip, or reveal the free-text field if it was custom
  obState.city = profile.city || "bangalore";
  var knownCities = ["bangalore","chennai","mumbai","delhi","hyderabad","kolkata","pune","kochi","ahmedabad","jaipur","lucknow","coimbatore","us"];
  var cityIsKnown = knownCities.indexOf(obState.city) !== -1;
  document.querySelectorAll("#city-chips .chip").forEach(function(c){
    c.classList.toggle("on", cityIsKnown ? c.dataset.val === obState.city : c.dataset.val === "other");
  });
  if(!cityIsKnown){
    showCityOtherInput();
    var cityOtherEl = document.getElementById("city-other-input");
    if(cityOtherEl) cityOtherEl.value = obState.city;
  }
  // Already-signed-in user editing their own settings — keep their verified
  // email (don't send them back through the Google sign-in gate), and show
  // the form directly rather than the auth gate.
  googleAuthEmail = profile.email || googleAuthEmail;
  const emailDisplay = document.getElementById("signed-in-email-display");
  if(emailDisplay) emailDisplay.textContent = googleAuthEmail || "—";
  document.getElementById("app").style.display="none";
  document.getElementById("onboarding").style.display="flex";
  document.getElementById("auth-gate").style.display="none";
  document.getElementById("onboarding-form").style.display="block";
  trackEvent("onboarding_step_seen", { step: 0, via: "settings_edit" });
}

function resetApp(){
  if(!confirm("Clear everything and start fresh? This cannot be undone.")) return;
  try { localStorage.clear(); } catch(e) {}
  plan=[];
  householdDiets=["vegetarian"];
  obState={city:"bangalore",diet:"",cuisine:[],heaviness:"medium",meals:["breakfast","lunch","dinner"],eggStyle:"any",eggCount:"3",health:[],servings:4};
  profile={name:"Friend",city:"bangalore",diet:"vegetarian",householdDiets:["vegetarian"],healthConditions:[],cuisine:[],heaviness:"medium",meals:["breakfast","lunch","dinner"],proteinTarget:null,eggStyle:"any",eggCount:"3",servings:4,customBfast:[],customLunch:[],customDinner:[],avoid:[]};
  ["ob-name","ob-bf","ob-lu","ob-di","ob-av"].forEach(function(id){var el=document.getElementById(id);if(el)el.value="";});
  ["diet-veg","diet-egg","diet-nonveg","diet-vegan","diet-jain"].forEach(function(id){var el=document.getElementById(id);if(el)el.checked=false;var label=document.getElementById(id+"-label");if(label){label.style.borderColor="var(--border)";label.style.background="var(--white)";}});
  var banner=document.getElementById("welcome-banner");if(banner)banner.remove();
  document.querySelectorAll(".ob-step").forEach(function(s,i){s.classList.toggle("active",i===0);});
  document.querySelectorAll(".prog-dot").forEach(function(d,i){d.classList.toggle("done",i===0);});
  isEditingSettings = false;
  const progDots = document.getElementById("ob-progress-dots");
  if(progDots) progDots.style.display = "none";
  googleAuthEmail = null;
  googleAuthName = null;
  document.getElementById("app").style.display="none";
  document.getElementById("onboarding").style.display="flex";
  document.getElementById("onboarding-form").style.display="none";
  document.getElementById("auth-gate").style.display="block";
  const errEl = document.getElementById("auth-error");
  if(errEl) errEl.style.display = "none";
  const statusEl = document.getElementById("auth-status");
  if(statusEl) statusEl.style.display = "none";
  const btn = document.getElementById("google-signin-btn");
  if(btn) btn.style.display = "flex";
  initGoogleSignIn();
}

// ═══════ GOOGLE SIGN-IN ═══════
// This is the front door for anyone who isn't already recognized on this
// browser (see init() below). It replaces the old free-typed email field:
// Google hands back a verified email, so (a) nobody can type a random or
// someone-else's email, and (b) we can check the server for an existing
// profile BEFORE showing any onboarding fields, so a returning user on a
// new device never sees — and never accidentally overwrites — a blank
// onboarding form. See ARCHITECTURE.md for the full flow.
//
// OAuth Client ID configured for getvaara.com. If you ever need to change it:
// console.cloud.google.com/apis/credentials -> Edit OAuth Client ID ->
// Authorized JavaScript origins must include https://getvaara.com.
// Copy the Client ID (ends in .apps.googleusercontent.com) and paste below.
const GOOGLE_CLIENT_ID = "230728664964-f1auoh4qa615ecfv3daeo3hhap590u5v.apps.googleusercontent.com";

let googleAuthEmail = null;
let googleAuthName = null;

// Decodes the JWT Google hands back, client-side only — no signature check.
// That's fine here: same trust model as the rest of this app (client-side only, see
// isOwner() above), and we only ever use the email as a lookup key, never as proof of
// anything sensitive. Don't reuse this pattern anywhere real auth matters.
