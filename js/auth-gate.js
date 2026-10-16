// Vaara — auth-gate.js
function showAuthGate(){
  // Preview is now the entry point, not an opt-in detour -- this just
  // moves to the sign-in/guest choice once someone's seen a real plan.
  trackEvent("preview_to_auth_gate", { __skipLocationCheck: true });
  document.getElementById("plan-preview").style.display = "none";
  // Founder story sits below plan-preview now (see markup comment) --
  // hide it too so the auth screen isn't followed by leftover content the
  // person never asked to keep reading.
  const founderStory = document.getElementById("founder-story");
  if (founderStory) founderStory.style.display = "none";
  document.getElementById("auth-gate").style.display = "block";
}

function continueAsGuestDirect(){
  // The "see a plan first" job is already done by the preview screen
  // that comes before this one now -- this is the original direct-to-form
  // guest path, just reached one screen later than it used to be.
  isGuestFlow = true;
  trackEvent("guest_flow_started", { via: "auth_gate", __skipLocationCheck: true });
  document.getElementById("auth-gate").style.display = "none";
  document.getElementById("onboarding-form").style.display = "block";
  // First-time visitor: they haven't generated a plan yet, so lead with the
  // form, not the price. The trial/pricing banner reappears once they're an
  // actual user (see settings-edit path) rather than before they've felt
  // any value at all.
  const trialBanner = document.getElementById("ob-trial-banner");
  if(trialBanner) trialBanner.style.display = "none";
  trackEvent("onboarding_step_seen", { step: 0, via: "guest", __skipLocationCheck: true });
  const emailDisplay = document.getElementById("signed-in-email-display");
  if(emailDisplay) emailDisplay.textContent = "Not signed in — you can add this later";
}

// Lets a guest attach a real Google account to the SAME plan they already
// have, rather than sending them back through onboarding from scratch —
// that would just be re-imposing the exact friction they chose to skip,
// except now with a plan they already built at stake. Deliberately its own
// small modal/button, not a reuse of the auth-gate button, since that one's
// callback (handleGoogleCredential) is wired for first-time onboarding, not
// for merging an email onto an existing in-progress session.
async function handleGuestUpgradeCredential(response){
  let payload;
  try { payload = decodeJwtPayload(response.credential); } catch(e){
    toast("Something went wrong reading your Google account. Try again.");
    return;
  }
  if(!payload || !payload.email){
    toast("Couldn't get an email from Google. Try again.");
    return;
  }
  const email = payload.email.trim().toLowerCase();
  const statusEl = document.getElementById("guest-upgrade-status");
  if(statusEl){ statusEl.style.display = "block"; statusEl.textContent = "Checking..."; }
  try {
    const res = await fetch("/.netlify/functions/profile?email=" + encodeURIComponent(email) + "&idToken=" + encodeURIComponent(response.credential));
    if(res.ok){
      const data = await res.json();
      if(data && data.profile){
        // An account already exists under this email — that one wins, same
        // as the normal restore flow elsewhere in the app, rather than
        // silently overwriting someone's existing saved plan with today's
        // guest session.
        profile = data.profile;
        profile.email = email;
        localStorage.setItem("vaara_profile", JSON.stringify(profile));
        googleAuthEmail = email;
        toast("Found your existing account — restoring that plan ✓");
        closeGuestUpgradeModal();
        renderPlan(); renderShopping(); renderCook();
        document.getElementById("user-greet").textContent = profile.name + " · ⚙️ Settings";
        document.getElementById("guest-signin-nudge").style.display = "none";
        return;
      }
    }
  } catch(e) { /* fall through to attaching email to current guest profile */ }
  // No existing account for this email — attach it to the CURRENT profile,
  // keeping everything they already built this session.
  profile.email = email;
  profile.isGuest = false;
  googleAuthEmail = email;
  try { localStorage.setItem("vaara_profile", JSON.stringify(profile)); } catch(e) {}
  saveNamedProfile(profile);
  try {
    fetch("/.netlify/functions/profile", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ email: profile.email, profile: profile }),
    }).catch(()=>{});
  } catch(e) {}
  trackEvent("guest_upgraded_to_account", { email });
  toast("Saved — your plan will now follow you across devices ✓");
  closeGuestUpgradeModal();
  const nudge = document.getElementById("guest-signin-nudge");
  if(nudge) nudge.style.display = "none";
}

function openGuestUpgradeModal(){
  if(document.getElementById("guest-upgrade-modal")) return;
  const modal = document.createElement("div");
  modal.id = "guest-upgrade-modal";
  modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px";
  modal.innerHTML = `
    <div style="background:var(--white);border-radius:16px;padding:24px;max-width:360px;width:100%;text-align:center">
      <div style="font-size:16px;font-weight:800;margin-bottom:6px">Save your plan for good</div>
      <div style="font-size:13px;color:var(--ink-soft);margin-bottom:16px;line-height:1.5">Sign in and this exact plan follows you to any device — nothing about today changes.</div>
      <div id="guest-upgrade-btn" style="display:flex;justify-content:center;min-height:44px"></div>
      <div id="guest-upgrade-status" style="display:none;font-size:12px;color:var(--ink-soft);margin-top:10px"></div>
      <div onclick="closeGuestUpgradeModal()" style="font-size:12px;color:var(--ink-faint);margin-top:14px;cursor:pointer;text-decoration:underline">Not now</div>
    </div>`;
  document.body.appendChild(modal);
  if(window.google && google.accounts && google.accounts.id){
    google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: handleGuestUpgradeCredential, use_fedcm_for_button: true });
    google.accounts.id.renderButton(document.getElementById("guest-upgrade-btn"), { theme: "outline", size: "large", width: 260, text: "continue_with" });
  }
}
function closeGuestUpgradeModal(){
  const modal = document.getElementById("guest-upgrade-modal");
  if(modal) modal.remove();
}

