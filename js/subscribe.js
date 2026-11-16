// Vaara — subscribe.js
async function submitSecureEmail(){
  const inputEl = document.getElementById("secure-email-input");
  const errEl = document.getElementById("secure-email-error");
  const trimmed = (inputEl ? inputEl.value : "").trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)){
    if(errEl) errEl.style.display = "block";
    if(inputEl) inputEl.style.borderColor = "#DC2626";
    return;
  }
  if(errEl) errEl.style.display = "none";
  profile.email = trimmed;
  try { localStorage.setItem("vaara_profile", JSON.stringify(profile)); } catch(e) {}
  saveNamedProfile(profile);
  try {
    await saveProfileToServer(trimmed, profile);
  } catch(e) {
    // Not user-blocking -- localStorage already saved above, so their
    // data isn't lost, just not yet synced to the backend. But this was
    // silently swallowing real failures with zero visibility, which is
    // exactly the kind of gap the daily usage digest is supposed to catch.
    trackEvent("js_error", { message: "Profile sync failed: " + String(e && e.message || e).slice(0,300), screen: "secure_email" });
  }
  trackEvent("email_added_retroactively");
  const modal = document.getElementById("secure-email-modal");
  if(modal) modal.style.display = "none";
  toast("Saved for future reference ✓");
}

// Owner emails always get full access, on any browser/device, with zero
// setup — no console command, no admin-panel grant, no expiry to babysit.
// The old localStorage flag (set via devtools console) still works too,
// as a fallback for testing on a browser where profile.email isn't set yet.
const OWNER_EMAILS = ["pawanram0823@gmail.com"];
function isOwner(){
  try {
    const email = ((profile && profile.email) || "").trim().toLowerCase();
    if(email && OWNER_EMAILS.includes(email)) return true;
  } catch(e){}
  return localStorage.getItem("vaara_owner_v2") === "true";
}

async function showRestoreByEmail(){
  const email = prompt("Enter the email you used when you first set up Vaara:");
  if(!email) return;
  const trimmed = email.trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)){
    toast("That doesn't look like a valid email");
    return;
  }
  toast("Looking for your plan...");
  try {
    const res = await fetch("/.netlify/functions/profile?email=" + encodeURIComponent(trimmed));
    if(res.status === 403){
      toast("That account is protected. Please use Sign in with Google to restore it.");
      return;
    }
    if(!res.ok){
      toast("No saved plan found for that email — you can set up fresh below");
      return;
    }
    const data = await res.json();
    if(data && data.profile){
      profile = data.profile;
      profile.email = trimmed;
      googleAuthEmail = trimmed; // so a later Settings edit can still save
      try { localStorage.setItem("vaara_profile", JSON.stringify(profile)); } catch(e) {}
      if(data.subscription && data.subscription.until && new Date(data.subscription.until) > new Date()){
        setSubStatus({state:"active", plan:data.subscription.plan||"granted", until:data.subscription.until, since:data.subscription.grantedAt||new Date().toISOString()});
      }
      trackEvent("restored_by_email");
      toast("Welcome back! Restoring your plan ✓");
      launchApp();
    } else {
      toast("No saved plan found for that email");
    }
  } catch(e) {
    toast("Couldn't reach the server — check your connection and try again");
  }
}
// SECURITY FIX: the old ?vaaraowner=KEY URL unlock was a hardcoded key sitting
// in plain text in shipped JS — anyone who saw the URL (or just viewed page
// source) could grant themselves permanent free access forever. Removed.
// To grant yourself owner access now, open browser devtools console on your
// own device and run: localStorage.setItem('vaara_owner_v2','true')
// This can't be triggered by a link, so it can't leak via sharing or forwarding.
(function checkOwnerUnlock(){
  // The "Use Pawan's saved dishes" shortcut is a personal testing convenience,
  // not a real feature — only reveal it for confirmed owners. Hidden by default
  // in the HTML itself now, so this can't fail open even if this script errors.
  try {
    if(localStorage.getItem("vaara_owner_v2") === "true"){
      const wrap = document.getElementById("pawan-defaults-btn-wrap");
      if(wrap) wrap.style.display = "block";
    }
  } catch(e){}
})();

function getTrialStart(){
  try {
    let start = localStorage.getItem("vaara_trial_start");
    if(!start){
      start = new Date().toISOString();
      localStorage.setItem("vaara_trial_start", start);
    }
    return new Date(start);
  } catch(e){
    return new Date();
  }
}

function getTrialDaysLeft(){
  const start = getTrialStart();
  const now = new Date();
  const elapsedMs = now - start;
  const elapsedDays = elapsedMs / (1000*60*60*24);
  const left = Math.ceil(TRIAL_DAYS - elapsedDays);
  return Math.max(left, 0);
}

function isTrialExpired(){
  return getTrialDaysLeft() <= 0;
}

function hasActiveSubscription(){
  const sub = getSubStatus();
  return sub && sub.state === "active";
}

// True if the user can generate new plans / use gated features right now
// Payments are paused for now: everything is free. Set to false to bring the trial and paywall back.
// The Razorpay and PayPal links, the webhook and the Subscribe tab content are untouched.
const FREE_FOR_NOW = true;

function canUseGatedFeatures(){
  if(FREE_FOR_NOW) return true;
  if(isOwner()) return true;
  return hasActiveSubscription() || !isTrialExpired();
}

function renderTrialStatus(){
  const el = document.getElementById("trial-status");
  const bannerEl = document.getElementById("trial-status-banner");
  if(FREE_FOR_NOW){ if(el) el.innerHTML = ""; if(bannerEl) bannerEl.innerHTML = ""; return; }
  let html = "";
  if(isOwner()){
    html = `<span style="font-size:12px;background:#F0FDF4;color:#166534;padding:4px 10px;border-radius:8px;font-weight:600">👑 Owner access</span>`;
  } else if(hasActiveSubscription()){
    html = "";
  } else {
    const daysLeft = getTrialDaysLeft();
    if(daysLeft > 0){
      html = `<span style="font-size:12px;background:#FEF3C7;color:#92400E;padding:4px 10px;border-radius:8px;font-weight:600">⏳ ${daysLeft} free day${daysLeft===1?"":"s"} left</span>`;
    } else {
      html = `<span style="font-size:12px;background:#FEE2E2;color:#991B1B;padding:4px 10px;border-radius:8px;font-weight:600">Trial ended — subscribe to keep planning</span>`;
    }
  }
  if(el) el.innerHTML = html;
  // The Subscribe tab's own copy above was the only place this ever showed —
  // meaning nobody saw their days-left count unless they specifically tapped
  // into Subscribe. This banner is the same info, same logic, just visible
  // from the moment the app loads, on whichever tab someone's actually on.
  if(bannerEl){
    bannerEl.innerHTML = html ? `<div style="display:flex;justify-content:center">${html}</div>` : "";
  }
}

// ── TEMPORARY TEST HELPERS — remove before final production deploy ──
function debugForceExpireTrial(){
  const fakeStart = new Date();
  fakeStart.setDate(fakeStart.getDate() - (TRIAL_DAYS + 1));
  localStorage.setItem("vaara_trial_start", fakeStart.toISOString());
  renderTrialStatus();
  toast("Trial force-expired for testing ✓");
}
function debugResetTrial(){
  localStorage.removeItem("vaara_trial_start");
  localStorage.removeItem("vaara_sub");
  getTrialStart();
  renderTrialStatus();
  renderSubStatus();
  toast("Trial reset to fresh 5-day window ✓");
}

// Shows a soft paywall overlay when a gated action is attempted after trial expiry
// ── Restore link: encodes the whole profile into a URL so it can be restored
// on another browser/device without any account or backend. Pure client-side.
// One-tap way for an already-happy user to bring in someone new — opens
// WhatsApp with a ready-made message, rather than expecting them to type
// their own pitch for the app from scratch (which almost nobody does).
function shareVaara(){
  trackEvent("share_tapped");
  // Real bug found 2026-09-29 (live audit): this used to point at the old
  // vaaram.netlify.app domain — now correctly uses getvaara.com and calls
  // it a "mobile web planner" rather than an "app" (no install required).
  const msg = "Hey! Have you tried Vaara yet? It's a mobile web planner — tell it your diet, household size, and cuisine, and it plans your whole week, builds the grocery list, and can even send the plan to your cook in Hindi, Kannada, or Tamil. Free to try, no card needed, no install: https://getvaara.com/";
  window.open("https://wa.me/?text=" + encodeURIComponent(msg), "_blank");
}
function showRestoreLink(){
  // Requires the profile to be saved server-side (profile.js) first.
  // Issues a short-lived token (72h) via restore-token.js — the URL carries
  // only the token, not the profile itself, so household names, diets, and
  // health conditions are never exposed in browser history or link previews.
  const email = profile && profile.email;
  if (!email) {
    toast("Save your profile first to generate a restore link");
    return;
  }
  const btn = document.getElementById("restore-link-btn");
  if (btn) { btn.disabled = true; btn.textContent = "Generating…"; }
  // Fix list item 4: this was missing the leading dot -- Netlify functions
  // live at /.netlify/functions/, not /netlify/functions/. The wrong path
  // 404s (Vaara's own page-not-found HTML), and that 404 body isn't JSON,
  // so r.json() below would throw -- caught by the .catch(), but the user
  // just saw a generic "check your connection" toast for what was actually
  // a routing bug, not a network problem.
  fetch("/.netlify/functions/restore-token", {
    method: "POST",
    headers: authHeaders(email, { "Content-Type": "application/json" }),
    body: JSON.stringify({ email })
  })
  .then(r => {
    if (!r.ok) throw new Error("restore-token request failed: " + r.status);
    return r.json();
  })
  .then(data => {
    if (btn) { btn.disabled = false; btn.textContent = "Get restore link"; }
    if (!data.ok || !data.token) { toast("Couldn't create link — try again"); return; }
    const url = window.location.origin + window.location.pathname + "?rt=" + data.token;
    const modal = document.createElement("div");
    modal.id = "restore-modal";
    modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px";
    modal.innerHTML = `
      <div style="background:var(--white);border-radius:16px;padding:24px;max-width:380px;width:100%">
        <div style="font-size:32px;margin-bottom:8px;text-align:center">🔗</div>
        <div style="font-size:16px;font-weight:800;margin-bottom:6px;text-align:center">Your restore link</div>
        <div style="font-size:13px;color:var(--ink-soft);margin-bottom:14px;text-align:center">Bookmark this or message it to yourself. Opening it on any browser or device brings back your full profile. Valid for 72 hours — you can generate a new one any time.</div>
        <textarea readonly style="width:100%;height:60px;font-size:11px;padding:10px;border:1px solid var(--border);border-radius:8px;margin-bottom:12px;resize:none" onclick="this.select()">${url}</textarea>
        <button onclick="navigator.clipboard.writeText('${url}').then(()=>toast('Link copied ✓')).catch(()=>{})" style="width:100%;background:var(--accent);color:#fff;border:none;padding:12px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;margin-bottom:8px">📋 Copy Link</button>
        <button onclick="document.getElementById('restore-modal').remove()" style="width:100%;background:transparent;color:var(--ink-faint);border:none;padding:8px;font-size:13px;cursor:pointer">Close</button>
      </div>`;
    document.body.appendChild(modal);
  })
  .catch(() => {
    if (btn) { btn.disabled = false; btn.textContent = "Get restore link"; }
    toast("Couldn't create link — check your connection");
  });
}

// On page load, check for a restore link and load the profile before anything else runs.
// Handles two formats:
//   ?rt=<token>   — new server-side token (restore-token.js → profile.js)
//   ?restore=<b64> — old base64 link (legacy; still works once for existing links)
(function checkRestoreLink(){
  try {
    const params = new URLSearchParams(window.location.search);

    // ── New format: ?rt=<token> ──
    const rtToken = params.get("rt");
    if (rtToken) {
      params.delete("rt");
      const clean = window.location.pathname + (params.toString() ? "?"+params.toString() : "");
      window.history.replaceState({}, "", clean);
      // Resolve token → email, then fetch profile
      // Fix list item 4: same missing-dot bug as showRestoreLink() above --
      // was calling /netlify/functions/restore-token (404) instead of
      // /.netlify/functions/restore-token, so opening a restore link never
      // actually worked. Also check r.ok before parsing JSON so an expired
      // (410) or not-found (404) token shows the real reason instead of
      // r.json() throwing on a non-JSON error body.
      fetch("/.netlify/functions/restore-token?token=" + encodeURIComponent(rtToken))
        .then(r => {
          if (!r.ok) {
            if (r.status === 410) throw new Error("expired");
            if (r.status === 404) throw new Error("not-found");
            throw new Error("request-failed");
          }
          return r.json();
        })
        .then(data => {
          if (!data.email) { toast("Restore link not found or expired"); return; }
          return fetch("/.netlify/functions/profile?email=" + encodeURIComponent(data.email) + "&rt=" + encodeURIComponent(rtToken));
        })
        .then(r => {
          if (r && !r.ok) throw new Error("profile fetch failed: " + r.status);
          return r && r.json();
        })
        .then(data => {
          if (data && data.profile) {
            rememberOwnerKey(data.profile.email, data.ownerKey);
            localStorage.setItem("vaara_profile", JSON.stringify(data.profile));
            toast("Profile restored ✓ — refreshing…");
            setTimeout(() => window.location.reload(), 800);
          }
        })
        .catch(e => {
          if (e && e.message === "expired") { toast("That restore link has expired — generate a new one"); return; }
          if (e && e.message === "not-found") { toast("Restore link not found or expired"); return; }
          toast("Couldn't restore profile — try again");
        });
      return;
    }

    // ── Legacy format: ?restore=<base64> — works once, then prompts to use new flow ──
    const restoreParam = params.get("restore");
    if(restoreParam){
      try {
        const decoded = JSON.parse(decodeURIComponent(atob(restoreParam)));
        if(decoded && typeof decoded === "object" && decoded.diet){
          localStorage.setItem("vaara_profile", JSON.stringify(decoded));
        }
      } catch(e){ /* malformed — ignore */ }
      params.delete("restore");
      const clean = window.location.pathname + (params.toString() ? "?"+params.toString() : "");
      window.history.replaceState({}, "", clean);
    }
  } catch(e){
    // Malformed restore link — ignore it and fall through to normal onboarding
  }
})();

function showPaywall(featureName){
  if(canUseGatedFeatures()) return false; // not blocked, proceed normally
  trackEvent("paywall_hit", { featureName: featureName || "unknown" });
  const modal = document.createElement("div");
  modal.id = "paywall-modal";
  modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px";
  modal.innerHTML = `
    <div style="background:var(--white);border-radius:16px;padding:24px;max-width:340px;width:100%;text-align:center">
      <div style="font-size:32px;margin-bottom:8px">🔒</div>
      <div style="font-size:16px;font-weight:800;margin-bottom:6px">Your free trial has ended</div>
      <div style="font-size:13px;color:var(--ink-soft);margin-bottom:16px">Subscribe to keep using ${featureName||"this feature"}. You can still see your last saved plan anytime.</div>
      <button onclick="document.getElementById('paywall-modal').remove();switchTab('subscribe')" style="width:100%;background:var(--accent);color:#fff;border:none;padding:12px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;margin-bottom:8px">See Plans →</button>
      <button onclick="document.getElementById('paywall-modal').remove()" style="width:100%;background:transparent;color:var(--ink-faint);border:none;padding:8px;font-size:13px;cursor:pointer">Maybe later</button>
    </div>`;
  document.body.appendChild(modal);
  return true; // blocked
}

// ── VAARA CONCIERGE intake ──
// Deliberately a lead-capture form, not a checkout -- see the comment above
// the Concierge card in the Subscribe tab for why. Pawan closes each pilot
// household personally (call/WhatsApp + a manually-sent payment link) once
// he's seen the application, rather than this being self-serve.
function showConciergeModal(){
  trackEvent("concierge_apply_opened");
  const modal = document.createElement("div");
  modal.id = "concierge-modal";
  modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;overflow-y:auto";
  modal.innerHTML = `
    <div style="background:var(--white);border-radius:16px;padding:22px;max-width:380px;width:100%">
      <div style="font-size:16px;font-weight:800;margin-bottom:4px;color:#92400E">🎯 Apply for the Concierge pilot</div>
      <div style="font-size:12px;color:var(--ink-soft);margin-bottom:16px">A few details so we can actually run your kitchen, not just guess at it. Pawan will personally reach out within 24 hours.</div>
      <input type="text" id="cc-name" placeholder="Your name" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;margin-bottom:8px">
      <input type="tel" id="cc-phone" placeholder="WhatsApp number" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;margin-bottom:8px">
      <input type="text" id="cc-city" placeholder="City" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;margin-bottom:8px">
      <input type="text" id="cc-household" placeholder="Household size (e.g. 4 adults, 2 kids)" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;margin-bottom:8px">
      <input type="text" id="cc-diet" placeholder="Diet (e.g. vegetarian, eggetarian)" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;margin-bottom:8px">
      <input type="tel" id="cc-cook-whatsapp" placeholder="Your cook's WhatsApp number (optional)" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;margin-bottom:8px">
      <textarea id="cc-pain" placeholder="What's the most annoying part of feeding your family right now?" rows="3" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:inherit;margin-bottom:12px;resize:vertical"></textarea>
      <div id="cc-status" style="font-size:12px;color:var(--ink-soft);margin-bottom:8px;display:none"></div>
      <button onclick="submitConciergeApplication()" style="width:100%;background:#92400E;color:#fff;border:none;padding:12px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;margin-bottom:8px">Submit application</button>
      <button onclick="document.getElementById('concierge-modal').remove()" style="width:100%;background:transparent;color:var(--ink-faint);border:none;padding:8px;font-size:13px;cursor:pointer">Not now</button>
    </div>`;
  document.body.appendChild(modal);
}

async function submitConciergeApplication(){
  const name = document.getElementById("cc-name")?.value?.trim();
  const phone = document.getElementById("cc-phone")?.value?.trim();
  const status = document.getElementById("cc-status");
  if(!name || !phone){
    if(status){ status.style.display="block"; status.style.color="#DC2626"; status.textContent="Name and WhatsApp number are required."; }
    return;
  }
  if(status){ status.style.display="block"; status.style.color="var(--ink-soft)"; status.textContent="Submitting..."; }
  try {
    const response = await fetch("/.netlify/functions/concierge-intake", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({
        name, phone,
        city: document.getElementById("cc-city")?.value?.trim() || "",
        householdSize: document.getElementById("cc-household")?.value?.trim() || "",
        diet: document.getElementById("cc-diet")?.value?.trim() || "",
        cookWhatsapp: document.getElementById("cc-cook-whatsapp")?.value?.trim() || "",
        biggestPain: document.getElementById("cc-pain")?.value?.trim() || "",
        email: (profile && profile.email) || "",
      }),
    });
    const data = await response.json();
    if(!response.ok || data.error){
      if(status){ status.style.color="#DC2626"; status.textContent="Something went wrong — please try again or message Pawan directly."; }
      return;
    }
    trackEvent("concierge_apply_submitted");
    const modalBody = document.querySelector("#concierge-modal > div");
    if(modalBody){
      modalBody.innerHTML = `
        <div style="text-align:center;padding:8px 0">
          <div style="font-size:32px;margin-bottom:8px">✅</div>
          <div style="font-size:15px;font-weight:800;margin-bottom:6px">You're on the list</div>
          <div style="font-size:13px;color:var(--ink-soft);margin-bottom:16px">Pawan will reach out on WhatsApp within 24 hours to get you set up.</div>
          <button onclick="document.getElementById('concierge-modal').remove()" style="width:100%;background:#92400E;color:#fff;border:none;padding:12px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer">Done</button>
        </div>`;
    }
  } catch(err){
    if(status){ status.style.color="#DC2626"; status.textContent="Couldn't reach the server — please try again."; }
  }
}

// ── Subscription state (tracked locally, billing managed manually via Razorpay links) ──
function getSubStatus(){
  try { return JSON.parse(localStorage.getItem("vaara_sub")||"null"); } catch(e){ return null; }
}
function setSubStatus(status){
  try { localStorage.setItem("vaara_sub", JSON.stringify(status)); } catch(e){}
  renderSubStatus();
}
function markSubscribed(plan){
  const planNames = isUS()
    ? {monthly:"Monthly ($5/mo)",quarterly:"Quarterly ($12/3mo)"}
    : {weekly:"Weekly (₹49/wk)",monthly:"Monthly (₹99/mo)",quarterly:"Quarterly (₹299/3mo)"};
  // Mark as pending, not active — we can't confirm payment without a backend webhook.
  // This just records intent; active status should be confirmed manually for now.
  setSubStatus({plan:plan,planLabel:planNames[plan],state:"pending",since:new Date().toISOString()});
  trackEvent("subscribe_intent", { plan: plan });
  toast("Opening payment page — come back here once you've paid ✓");
}
function requestPause(){
  const sub=getSubStatus();
  if(!sub || sub.state!=="active"){
    toast("You don't have an active plan to pause yet.");
    return;
  }
  if(!confirm("Mark your "+sub.planLabel+" as paused in this app? This does not change any payment. Plans do not renew automatically, so you are only charged when you pay again.")) return;
  setSubStatus({...sub, state:"paused", pausedOn:new Date().toISOString()});
  const statusEl=document.getElementById("pause-status");
  if(statusEl){
    statusEl.style.display="block";
    statusEl.innerHTML='Marked as paused in this app. Nothing is charged automatically, so you only pay when you choose to. Questions about a payment? <a href="https://wa.me/919886811216?text='+encodeURIComponent("Hi! I have a question about my Vaara payment ("+sub.planLabel+").")+'" target="_blank" rel="noopener" style="color:var(--accent);font-weight:700">Message us on WhatsApp</a>';
  }
}
function renderSubStatus(){
  const el=document.getElementById("sub-status");
  if(!el) return;
  const sub=getSubStatus();
  if(!sub){
    el.innerHTML='<span style="font-size:12px;color:var(--ink-faint)">No active subscription — you are on the free trial.</span>';
    return;
  }
  if(sub.state==="paused"){
    el.innerHTML='<span style="font-size:12px;background:#FEF3C7;color:#92400E;padding:4px 10px;border-radius:8px;font-weight:600">⏸ Paused — '+sub.planLabel+'</span>';
  } else if(sub.state==="pending"){
    el.innerHTML='<span style="font-size:12px;background:#DBEAFE;color:#1E40AF;padding:4px 10px;border-radius:8px;font-weight:600">⏳ Payment pending — '+sub.planLabel+'</span>';
  } else {
    el.innerHTML='<span style="font-size:12px;background:var(--green-bg);color:var(--green);padding:4px 10px;border-radius:8px;font-weight:600">✓ Active — '+sub.planLabel+'</span>';
  }
}

// Real bug (secondary fix list): the Subscribe tab is left showing whatever
// it rendered when the person last tapped it -- but the Razorpay/PayPal
// links open in a NEW tab (target="_blank"), specifically so paying doesn't
// navigate them away from Vaara. That means the expected path back is
// switching back to this tab, not an in-app "Back" tap -- and nothing was
// listening for that, so "Payment pending" (or the trial banner, or old
// pricing) just sat there stale until a manual reload. This re-renders the
// same three Subscribe-tab pieces switchTab() already renders on open,
// whenever the tab regains visibility while Subscribe is the active screen.
// NOTE this only re-reads what's already stored locally (localStorage +
// profile) -- there's no endpoint yet for the client to ask the server
// "did my payment actually land," so a payment that succeeded via the
// webhook still shows "pending" here until a manual/admin grant updates it.
// That's a real, separate gap (worth its own session), not something this
// visibility fix can close on its own.
document.addEventListener("visibilitychange", function(){
  if(document.visibilityState !== "visible") return;
  const subscribeTabOn = document.getElementById("tc-subscribe")?.classList.contains("on");
  if(!subscribeTabOn) return;
  renderSubStatus();
  renderTrialStatus();
  renderSubscribePricing();
});

