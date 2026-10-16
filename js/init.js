// Vaara — init.js
// ═══════ STARTUP ═══════
// This MUST be the last <script> loaded. All functions from every other
// file are available synchronously at this point, so we no longer need
// setTimeout(fn, 0) to wait for declarations. (With separate files,
// setTimeout(0) can fire between HTTP fetches, before later scripts load.)
(function init(){
  // Apply the seasonal tint immediately using today's real month, so
  // onboarding gets it too — not just after the Plan tab first renders.
  try {
    const nowMonth = new Date().getMonth();
    const nowSeason = nowMonth>=2&&nowMonth<=5?"SUMMER":nowMonth>=6&&nowMonth<=9?"MONSOON":"WINTER";
    applySeasonalBackground(nowSeason);
  } catch(e) {}
  // Festival banner: all consts (FESTIVALS etc.) are already declared
  // because this script loads last — no need to defer.
  try {
    const fest = getActiveFestival();
    if(fest && fest.occasionVal && !selectedOccasion){
      const chipEl = document.querySelector(`.chip[data-val="${fest.occasionVal}"]`);
      if(chipEl) selOccasion(chipEl); // also triggers renderPayasamCard()
    }
    renderFestivalBanner();
  } catch(e) {}
  try {
    const saved = localStorage.getItem("vaara_profile");
    if(saved){
      const p = JSON.parse(saved);
      // A valid saved profile means this is a returning user — go straight to
      // their current week, no "welcome back, tap to continue" gate. Nobody
      // wants to re-confirm their own identity every time they open an app.
      // (Settings are still one tap away via the name/gear icon if they ever
      // want to change diet, cuisine, or anything else.)
      if(p && p.diet){
        profile = migrateProteinTarget(p);
        trackEvent("app_reopened");
        // All scripts are loaded — launchApp can run synchronously now.
        // (The old setTimeout(launchApp, 0) was needed in the monolith to
        // wait for consts declared later in the same file; with separate
        // files loaded in order, everything is already available.)
        launchApp();
        return;
      }
    }
  } catch(e) {}
  // No local profile — this browser doesn't recognize the person. Show the
  // Google sign-in gate rather than jumping straight to onboarding; see
  // initGoogleSignIn()/handleGoogleCredential() above for why.
  initGoogleSignIn();

  // Small social-proof counter on the sign-in screen — public, no key
  // needed (see public-stats.js). Fails silently and just stays hidden if
  // the fetch doesn't work, since this is a nice-to-have, never something
  // that should visibly break the page.
  fetch("/.netlify/functions/public-stats")
    .then(r => r.ok ? r.json() : null)
    .then(data => {
      if(data && data.plansCreated > 0){
        const el = document.getElementById("plans-created-counter");
        if(el){
          el.textContent = data.plansCreated.toLocaleString() + (data.plansCreated === 1 ? " person has" : " people have") + " planned meals with Vaara";
          el.style.display = "block";
        }
      }
    })
    .catch(() => {});

  // Initialize protein slider fill to match its starting value
  const proteinSlider = document.getElementById('protein-range');
  if(proteinSlider){ if(profile&&profile.proteinTarget) setProteinTarget(profile.proteinTarget); else showProteinUnset(); }
  renderFamilyProtein();

  // Start the trial clock on first real use
  getTrialStart();

  // Wire up the Report a Problem WhatsApp link
  const reportLink = document.getElementById('report-problem-link');
  if(reportLink){
    const msg = encodeURIComponent("Hi Pawan, I found a glitch in Vaara. Here's what happened: ");
    reportLink.href = "https://wa.me/919886811216?text=" + msg;
  }

})();
