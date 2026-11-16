// Vaara — auth.js
function decodeJwtPayload(token){
  const base64Url = token.split(".")[1];
  const base64 = base64Url.replace(/-/g,"+").replace(/_/g,"/");
  const jsonPayload = decodeURIComponent(atob(base64).split("").map(function(c){
    return "%" + ("00"+c.charCodeAt(0).toString(16)).slice(-2);
  }).join(""));
  return JSON.parse(jsonPayload);
}

function showAuthStatus(msg){
  const el = document.getElementById("auth-status");
  if(el){ el.style.display = "block"; el.textContent = msg; }
  const errEl = document.getElementById("auth-error");
  if(errEl) errEl.style.display = "none";
}
function hideAuthStatus(){
  const el = document.getElementById("auth-status");
  if(el) el.style.display = "none";
}
function showAuthError(msg){
  hideAuthStatus();
  const errEl = document.getElementById("auth-error");
  const msgEl = document.getElementById("auth-error-msg");
  if(msgEl) msgEl.textContent = msg;
  if(errEl) errEl.style.display = "block";
  const btn = document.getElementById("google-signin-btn");
  if(btn) btn.style.display = "flex";
}
function retryGoogleAuth(){
  const errEl = document.getElementById("auth-error");
  if(errEl) errEl.style.display = "none";
  initGoogleSignIn();
}
function toggleAuthGateStory(){
  const extra = document.getElementById("story-extra-copy");
  const link = document.getElementById("story-toggle-link");
  if(!extra || !link) return;
  const isOpen = extra.style.display === "block";
  extra.style.display = isOpen ? "none" : "block";
  link.textContent = isOpen ? "Why I built this →" : "Show less ↑";
}

function toggleWhatYouGet(){
  const body = document.getElementById("whatyouget-body");
  const link = document.getElementById("whatyouget-toggle-link");
  if(!body || !link) return;
  const isOpen = body.style.display === "block";
  body.style.display = isOpen ? "none" : "block";
  link.textContent = isOpen ? "See what's included →" : "Show less ↑";
}

// Header actions dropdown (see app-bar markup comment, 2026-09-29 audit
// fix) -- closes on a second tap of the button, on choosing an item
// (each item's onclick calls closeAppMenu() first), or on tapping
// anywhere else on the page.
function toggleAppMenu(){
  const menu = document.getElementById("app-menu-dropdown");
  if(!menu) return;
  const isOpen = menu.style.display === "block";
  menu.style.display = isOpen ? "none" : "block";
}
function closeAppMenu(){
  const menu = document.getElementById("app-menu-dropdown");
  if(menu) menu.style.display = "none";
}
document.addEventListener("click", function(e){
  const menu = document.getElementById("app-menu-dropdown");
  const btn = document.getElementById("app-menu-btn");
  if(!menu || menu.style.display !== "block") return;
  if(menu.contains(e.target) || (btn && btn.contains(e.target))) return;
  menu.style.display = "none";
});

function initGoogleSignIn(){
  if(!window.google || !google.accounts || !google.accounts.id){
    // The Google script loads async — on a slow connection it may not be
    // ready yet. Retry briefly before giving up and showing an error.
    initGoogleSignIn._tries = (initGoogleSignIn._tries || 0) + 1;
    if(initGoogleSignIn._tries < 20){
      setTimeout(initGoogleSignIn, 250);
    } else {
      showAuthError("Couldn't load Google Sign-In. Check your connection and reload the page.");
    }
    return;
  }
  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: handleGoogleCredential,
    // Chrome's ongoing third-party-cookie deprecation is a well-documented
    // cause of "Couldn't check your account" -- Google Identity Services
    // needs this explicitly set to use the modern FedCM API instead of
    // relying on third-party cookies that are increasingly blocked by
    // default.
    use_fedcm_for_button: true,
  });
  const btn = document.getElementById("google-signin-btn");
  if(btn){
    btn.innerHTML = "";
    btn.style.display = "flex";
    // "medium"/outline, not "large" -- guest is the primary action now
    // (see auth-gate markup), this is the secondary option below it.
    google.accounts.id.renderButton(btn, { theme: "outline", size: "medium", width: 240, text: "continue_with" });
  }
}

async function handleGoogleCredential(response){
  let payload;
  try {
    payload = decodeJwtPayload(response.credential);
  } catch(e){
    showAuthError("Something went wrong reading your Google account. Please try again.");
    return;
  }
  if(!payload || !payload.email){
    showAuthError("Couldn't get an email from Google. Please try again.");
    return;
  }
  googleAuthEmail = payload.email.trim().toLowerCase();
  googleAuthName = payload.given_name || payload.name || "";
  lastGoogleIdToken = response.credential;
  const btn = document.getElementById("google-signin-btn");
  if(btn) btn.style.display = "none";
  showAuthStatus("Checking your account...");
  try {
    const res = await fetch("/.netlify/functions/profile?email=" + encodeURIComponent(googleAuthEmail) + "&idToken=" + encodeURIComponent(response.credential));
    if(res.ok){
      const data = await res.json();
      rememberOwnerKey(googleAuthEmail, data && data.ownerKey);
      if(data && data.profile){
        // Existing profile found — this is a returning user on a new device.
        // Skip onboarding entirely; land straight on their current plan.
        profile = data.profile;
        profile.email = googleAuthEmail;
        try { localStorage.setItem("vaara_profile", JSON.stringify(profile)); } catch(e) {}
        // Pick up any admin-granted paid access (see admin.js) — this is
        // what actually makes "give someone a free month" do something,
        // since clicking Subscribe alone never confirms payment.
        if(data.subscription && data.subscription.until && new Date(data.subscription.until) > new Date()){
          setSubStatus({state:"active", plan:data.subscription.plan||"granted", until:data.subscription.until, since:data.subscription.grantedAt||new Date().toISOString()});
        }
        trackEvent("restored_by_google");
        toast("Welcome back! Restoring your plan ✓");
        launchApp();
        return;
      }
    } else if(res.status !== 404){
      // A real server error, not just "no profile yet" — fail closed rather
      // than letting the person fall through to a blank onboarding form that
      // could silently overwrite something on retry.
      showAuthError("Couldn't check your account. Check your connection and try again.");
      return;
    }
  } catch(e){
    showAuthError("Couldn't reach the server. Check your connection and try again.");
    return;
  }
  // No existing profile for this email — genuinely new signup. Proceed into
  // the (shortened) onboarding form with the verified email already in hand.
  isEditingSettings = false;
  hideAuthStatus();
  document.getElementById("auth-gate").style.display = "none";
  document.getElementById("onboarding-form").style.display = "block";
  // Same reasoning as the guest path: a brand-new signup shouldn't hit the
  // trial/pricing banner before generating a single plan.
  const trialBanner = document.getElementById("ob-trial-banner");
  if(trialBanner) trialBanner.style.display = "none";
  const emailDisplay = document.getElementById("signed-in-email-display");
  if(emailDisplay) emailDisplay.textContent = googleAuthEmail;
  const nameEl = document.getElementById("ob-name");
  if(nameEl && !nameEl.value) nameEl.value = googleAuthName;
  trackEvent("google_signup_new", { __skipLocationCheck: true });
  trackEvent("onboarding_step_seen", { step: 0, via: "google", __skipLocationCheck: true });
}

// ═══════ STARTUP ═══════
// The init IIFE has been moved to init.js — it must be the LAST script
// loaded so that all functions from every file are available when it runs.
// With separate <script> files, setTimeout(fn, 0) can fire between script
// loads (the browser processes the event loop between HTTP fetches), so
// deferring no longer guarantees all declarations exist. Running init from
// the final script avoids that entirely.

