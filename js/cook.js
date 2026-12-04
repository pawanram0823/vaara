// Vaara — cook.js
// ═══════ COOK TAB ═══════
function selLang(el){
  document.querySelectorAll(".lang-btn").forEach(b=>b.classList.remove("on"));
  el.classList.add("on");cookLang=el.dataset.lang;
  saveCookDetails(); // language is part of the standing cook relationship too, not just name
  renderCook();
}
function selCookFormat(el){
  // Scoped to el's own .chips row (el.closest), same pattern as selChip()
  // -- .chip is reused all over the app, a bare querySelectorAll(".chip")
  // here would wrongly toggle diet/city/occasion chips elsewhere too.
  el.closest(".chips").querySelectorAll(".chip").forEach(c=>c.classList.remove("on"));
  el.classList.add("on");
  cookFormat=el.dataset.val;
  renderCook();
}

// ═══════ COOK AS A STANDING RELATIONSHIP ═══════
// Before this, cookLang reset to "english" on every single page load --
// no memory of who the cook is or what language they speak, so the
// language had to be reselected every single time before sending
// anything. This is the fix: name + language now live in profile.cook,
// persisted the same way as the rest of the profile (localStorage +
// existing server sync) -- set once, remembered from then on.
// Deliberately NOT added to onboarding -- optional, lives only here in
// the Send to Cook tab, exactly where it's relevant, never a mandatory
// field blocking anyone from finishing signup.
function saveCookDetails(nameOverride){
  if(!profile.cook) profile.cook = {};
  if(nameOverride !== undefined) profile.cook.name = nameOverride.trim();
  profile.cook.language = cookLang;
  try { localStorage.setItem("vaara_profile", JSON.stringify(profile)); } catch(e) {}
}

function loadCookDetails(){
  if(!profile.cook) return;
  const nameEl = document.getElementById("cook-name-input");
  if(nameEl && profile.cook.name) nameEl.value = profile.cook.name;
  if(profile.cook.language){
    cookLang = profile.cook.language;
    document.querySelectorAll(".lang-btn").forEach(b=>{
      b.classList.toggle("on", b.dataset.lang === cookLang);
    });
  }
  const phoneEl = document.getElementById("cook-phone-input");
  if(phoneEl){
    const saved = localStorage.getItem("vaara_cook_phone") || "";
    if(saved) phoneEl.value = saved;
  }
  renderReminderUI();
}

// ═══════ TODAY RESOLUTION (V05) ═══════
// Whole local calendar days from a to b. Uses UTC arithmetic on the local
// y/m/d so a daylight-saving change can never shift the answer by a day.
function calendarDayDiff(a,b){
  return Math.round((Date.UTC(b.getFullYear(),b.getMonth(),b.getDate())-Date.UTC(a.getFullYear(),a.getMonth(),a.getDate()))/86400000);
}
// Index 0-6 of today inside the week starting at `start`, or -1 if today is not in it.
function resolveTodayIndex(start,now){
  const n=calendarDayDiff(start,now||new Date());
  return (n>=0&&n<=6)?n:-1;
}
function mondayOfWeek(d){
  const r=new Date(d); r.setHours(0,0,0,0);
  const dow=r.getDay();
  r.setDate(r.getDate()-(dow===0?6:dow-1));
  return r;
}
function formatShortDate(d){
  const days=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]}`;
}
function switchCookToCurrentWeek(){
  changeWeek(calendarDayDiff(startDate,mondayOfWeek(new Date())));
}

// Every cook message travels into a home Vaara has never met, so it carries
// one quiet line back to the app. ?r=cook lets us count who arrives from it.
const COOK_MSG_FOOTER = "\n\nPlanned with Vaara · getvaara.com/?r=cook";
function renderCook(){
  if(!plan.length){
    document.getElementById("cook-output").innerHTML=`<div style="text-align:center;padding:24px 12px">
      <svg width="64" height="64" viewBox="0 0 64 64" style="margin-bottom:6px">
        <ellipse cx="32" cy="34" rx="22" ry="7" fill="none" stroke="var(--ink-faint)" stroke-width="2"/>
        <ellipse cx="32" cy="34" rx="12" ry="4" fill="none" stroke="var(--ink-faint)" stroke-width="1.5"/>
      </svg>
      <div style="color:var(--ink-soft)">Generate your plan first, then come back here.</div>
    </div>`;
    cookMsgSendable=false;
    return;
  }
  const fixBtn=document.getElementById("cook-today-fix");
  const copyBtnEl=document.getElementById("copy-btn");
  const setSendable=(ok)=>{
    cookMsgSendable=ok;
    if(fixBtn) fixBtn.style.display=ok?"none":"block";
    if(copyBtnEl){ copyBtnEl.disabled=!ok; copyBtnEl.style.opacity=ok?"":".45"; }
  };
  if(cookFormat==="today"){
    // V05 (7 Oct 2026 audit): this used to fall back to day 0 whenever today
    // was outside the displayed week, which on any non-Monday meant sending
    // NEXT week's Monday to the cook labelled as today. Today is now resolved
    // by calendar date only; if it is not in the displayed plan the box shows
    // a notice (never a sendable message) with a one-tap switch to this week.
    const now=new Date();
    const idx=resolveTodayIndex(startDate,now);
    if(idx<0||!plan[idx]){
      const wk=getWeekDates();
      const last=wk[6]||wk[wk.length-1];
      document.getElementById("cook-output").textContent=
        `Today (${formatShortDate(now)}) is not in the plan you are viewing.\n\nThis plan runs ${wk[0].day} ${wk[0].date} ${wk[0].month} to ${last.day} ${last.date} ${last.month}. Nothing has been written for your cook, so nothing wrong can be sent.`;
      setSendable(false);
      return;
    }
    const dayNameList={
      english:['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'],
      hindi:['सोमवार','मंगलवार','बुधवार','गुरुवार','शुक्रवार','शनिवार','रविवार'],
      kannada:['ಸೋಮವಾರ','ಮಂಗಳವಾರ','ಬುಧವಾರ','ಗುರುವಾರ','ಶುಕ್ರವಾರ','ಶನಿವಾರ','ಭಾನುವಾರ'],
      tamil:['திங்கள்','செவ்வாய்','புதன்','வியாழன்','வெள்ளி','சனி','ஞாயிறு'],
    }[cookLang]||['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
    const monthShort=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    // The real date goes into the outgoing message, so the cook can see which day it is for.
    const dayLabel=`${dayNameList[(now.getDay()+6)%7]} ${now.getDate()} ${monthShort[now.getMonth()]}`;
    const dayFn=COOK_DAILY_TRANSLATIONS[cookLang]||COOK_DAILY_TRANSLATIONS.english;
    let msg=dayFn(profile.name, plan[idx], dayLabel);
    if(weekNote && weekNote.trim()){
      msg=`📝 ${weekNote.trim()}\n\n`+msg;
    }
    const vegToday=approvedVegFor(localDateStr(now),plan[idx]);
    if(vegToday.length){
      const vegLabel={english:"Vegetables to cut today:",hindi:"आज काटने की सब्ज़ियाँ:",kannada:"ಇಂದು ಕತ್ತರಿಸಬೇಕಾದ ತರಕಾರಿಗಳು:",tamil:"இன்று நறுக்க வேண்டிய காய்கறிகள்:"}[cookLang]||"Vegetables to cut today:";
      msg+="\n\n"+vegLabel+" "+vegToday.join(", ");
    }
    msg+=COOK_MSG_FOOTER;
    document.getElementById("cook-output").textContent=msg;
    setSendable(true);
    return;
  }
  const fn=COOK_TRANSLATIONS[cookLang]||COOK_TRANSLATIONS.english;
  let msg=fn(profile.name,plan);
  if(weekNote && weekNote.trim()){
    msg=`📝 ${weekNote.trim()}\n\n`+msg;
  }
  msg+=COOK_MSG_FOOTER;
  document.getElementById("cook-output").textContent=msg;
  setSendable(true);
}
function copyPlan(){
  if(!cookMsgSendable){ toast("Nothing to send yet. Switch to this week's plan first."); return; }
  const txt=document.getElementById("cook-output").textContent;
  navigator.clipboard.writeText(txt).then(()=>{
    const btn=document.getElementById("copy-btn");
    btn.textContent="✓ Copied! Open WhatsApp and paste.";
    btn.classList.add("copied");
    setTimeout(()=>{btn.textContent="📋 Copy message for cook";btn.classList.remove("copied");},3000);
  }).catch(()=>toast("Couldn't copy. Select and copy manually."));
}
function saveCookPhone(val){
  const phone=(val||"").trim().replace(/\s+/g,"");
  if(phone) localStorage.setItem("vaara_cook_phone",phone);
}
function sendPlanWhatsApp(){
  if(!cookMsgSendable){ toast("Nothing to send yet. Switch to this week's plan first."); return; }
  const txt=document.getElementById("cook-output").textContent;
  if(!txt||txt.startsWith("Your plan will appear")){toast("Generate a plan first");return;}
  const phone=(document.getElementById("cook-phone-input")||{}).value||localStorage.getItem("vaara_cook_phone")||"";
  const clean=phone.replace(/\D/g,"");
  const url=clean
    ?"https://wa.me/"+clean+"?text="+encodeURIComponent(txt)
    :"https://wa.me/?text="+encodeURIComponent(txt);
  window.open(url,"_blank");
}

// ═══════ VEGGIES TO CUT ═══════
// Vaara suggests which fresh vegetables each day's dishes need; the person removes anything
// wrong and approves. Only approved lists are ever sent to the cook or put in the reminder, and
// an approved list is dropped automatically if that day's dishes change afterwards.
let vegDraft = null; // [{date, label, dishes:[], veg:[]}]
function dayDishes(d){ return [d&&d.bfastName, d&&d.lunch, d&&d.dinner].filter(x=>typeof x==="string"&&x.trim()).map(x=>x.trim()); }
function vegSignature(dishes){ return dishes.join("|"); }
// The approved vegetable list for a date, or [] if none or if that day's dishes have changed since.
function approvedVegFor(dateStr, d){
  const c = (profile && profile.cook) || {};
  const list = c.veg && c.veg[dateStr], sig = c.vegFor && c.vegFor[dateStr];
  if(!Array.isArray(list) || !list.length || sig !== vegSignature(dayDishes(d))) return [];
  return list;
}
async function loadVeggies(){
  const st=document.getElementById("veg-status"), chip=document.getElementById("veg-get-chip");
  if(!plan.length){ if(st) st.textContent="Make your plan first, then come back here."; return; }
  const todayStr=localDateStr(new Date()), rows=[];
  plan.forEach((d,i)=>{
    const dt=new Date(startDate); dt.setDate(dt.getDate()+i);
    const ds=localDateStr(dt), dishes=dayDishes(d);
    if(ds>=todayStr && dishes.length) rows.push({date:ds, label:formatShortDate(dt), dishes, veg:[]});
  });
  if(!rows.length){ if(st) st.textContent="No upcoming days in this plan."; return; }
  if(chip) chip.style.pointerEvents="none";
  if(st) st.textContent="Working out the vegetables...";
  try{
    const all=[...new Set(rows.flatMap(r=>r.dishes))];
    const res=await fetch("/.netlify/functions/plan-veggies",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({dishes:all})});
    if(!res.ok) throw new Error("HTTP "+res.status);
    const data=await res.json(), map=data.veg||{};
    rows.forEach(r=>{
      const seen=new Set();
      r.dishes.forEach(dn=>(map[dn]||[]).forEach(v=>{ if(!seen.has(v.toLowerCase())){ seen.add(v.toLowerCase()); r.veg.push(v); } }));
    });
    vegDraft=rows; trackEvent("veg_list_made");
    if(st) st.textContent="";
    renderVeggieDraft();
  }catch(e){
    if(st) st.textContent="Couldn't get the list just now. Try again in a minute.";
  }finally{ if(chip) chip.style.pointerEvents=""; }
}
function renderVeggieDraft(){
  const box=document.getElementById("veg-list"); if(!box) return;
  box.textContent="";
  if(!vegDraft||!vegDraft.length) return;
  vegDraft.forEach((r,i)=>{
    const row=document.createElement("div"); row.style.cssText="margin-top:12px";
    const h=document.createElement("div"); h.style.cssText="font-size:12px;font-weight:700;color:var(--ink);margin-bottom:6px"; h.textContent=r.label;
    const sub=document.createElement("div"); sub.style.cssText="font-size:11px;color:var(--ink-faint);margin-bottom:6px"; sub.textContent=r.dishes.join(" · ");
    row.appendChild(h); row.appendChild(sub);
    if(!r.veg.length){
      const none=document.createElement("div"); none.className="cook-sub"; none.style.marginBottom="0"; none.textContent="No vegetables to cut, or not sure. Nothing will be sent for this day.";
      row.appendChild(none);
    }
    const chips=document.createElement("div"); chips.className="chips";
    r.veg.forEach((v,j)=>{
      const c=document.createElement("div"); c.className="chip on"; c.textContent=v+"  ✕";
      c.addEventListener("click",()=>{ vegDraft[i].veg.splice(j,1); renderVeggieDraft(); });
      chips.appendChild(c);
    });
    row.appendChild(chips); box.appendChild(row);
  });
  const ok=document.createElement("div"); ok.className="chip on"; ok.style.cssText="margin-top:14px;text-align:center"; ok.textContent="Looks right, approve";
  ok.addEventListener("click",approveVeggies);
  box.appendChild(ok);
}
function approveVeggies(){
  if(!vegDraft) return;
  if(!profile.cook) profile.cook={};
  profile.cook.veg={}; profile.cook.vegFor={};
  vegDraft.forEach(r=>{ if(r.veg.length){ profile.cook.veg[r.date]=r.veg.slice(); profile.cook.vegFor[r.date]=vegSignature(r.dishes); } });
  try{ localStorage.setItem("vaara_profile",JSON.stringify(profile)); }catch(e){}
  const n=Object.keys(profile.cook.veg).length;
  const st=document.getElementById("veg-status");
  if(st) st.textContent = n ? "Approved for "+n+" day"+(n===1?"":"s")+". Your reminder will name these vegetables, and today's message to your cook will include them."
                            : "Nothing approved: every day was empty.";
  document.getElementById("veg-list").textContent=""; vegDraft=null;
  trackEvent("veg_list_approved",{days:n});
  doReminderSync(); renderCook();
}

// ═══════ COOK REMINDER ═══════
// A push notification at a time the person chooses, naming what is cooking
// today. Tapping it opens Send to Cook on "Just today", ready to copy or
// WhatsApp to the cook in their language. The notification is sent by the
// send-push-reminders function from a small copy of the plan stored via
// push-plan-sync, because plans live on the device, not the server.
// India only (the Send to Cook tab is India only); times are IST.
const REM_DEFAULT_TIME = "07:00";

function localDateStr(d){
  const x = new Date(d);
  return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0");
}
function remTimeLabel(hhmm){
  const [h,m] = hhmm.split(":").map(Number);
  return ((h%12)||12)+":"+String(m).padStart(2,"0")+" "+(h<12?"AM":"PM");
}
// Reminders go out once an hour, on the hour (IST). A time saved before that
// change, like 06:45, really arrives at the next whole hour, so show and keep
// it as that hour (06:45 becomes 07:00, 23:30 becomes 00:00).
function wholeHour(hhmm){
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm||"");
  if(!m) return REM_DEFAULT_TIME;
  const h = (Number(m[1]) + (m[2]==="00" ? 0 : 1)) % 24;
  return String(h).padStart(2,"0")+":00";
}
function getReminderPrefs(){
  const r = (profile && profile.cook && profile.cook.reminder) || {};
  return { on: !!r.on, time: r.time ? wholeHour(r.time) : REM_DEFAULT_TIME };
}
function setReminderPrefs(prefs){
  if(!profile.cook) profile.cook = {};
  profile.cook.reminder = { on: prefs.on, time: prefs.time };
  try { localStorage.setItem("vaara_profile", JSON.stringify(profile)); } catch(e) {}
}
function renderReminderUI(){
  const chip=document.getElementById("rem-on-chip");
  const sel=document.getElementById("rem-time"), st=document.getElementById("rem-status");
  if(!chip||!sel||!st) return;
  const prefs=getReminderPrefs();
  chip.classList.toggle("on", prefs.on);
  chip.textContent = prefs.on ? "Reminder on ✓  (tap to turn off)" : "Turn on reminder";
  sel.value = prefs.time;
  st.textContent = prefs.on
    ? "You'll get it at "+remTimeLabel(prefs.time)+" on every day that is in your plan. Tap it to open Send to Cook."
    : "Pick a time, then tap Turn on reminder. It is off until you do.";
}
// Asks for notification permission (only ever from a tap), subscribes this
// device, and makes sure the server has the subscription stored under the
// right email before any plan is synced. Returns the subscription or null.
async function ensurePushSubscription(){
  if(!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification==="undefined"){
    toast("Reminders aren't supported here. On iPhone, add Vaara to your Home Screen first.", 4500);
    return null;
  }
  try {
    const permission = Notification.permission==="granted" ? "granted" : await Notification.requestPermission();
    if(permission!=="granted"){
      trackEvent("push_permission_denied");
      toast("Notifications are blocked. Allow them in your phone settings for Vaara.", 4500);
      return null;
    }
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });
    await fetch("/.netlify/functions/push-subscribe", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ subscription, email: (profile && profile.email) || null }),
    });
    return subscription;
  } catch(err) {
    trackEvent("js_error", { message: "Reminder subscribe failed: " + String(err && err.message || err).slice(0,300), screen: currentScreenLabel() });
    toast("Couldn't turn on reminders. Try again?");
    return null;
  }
}
async function toggleCookReminder(){
  const prefs = getReminderPrefs();
  if(prefs.on){
    prefs.on = false; setReminderPrefs(prefs); renderReminderUI();
    await doReminderSync(); trackEvent("cook_reminder_off");
    toast("Reminder off");
    return;
  }
  const sub = await ensurePushSubscription();
  if(!sub) return;
  prefs.on = true; setReminderPrefs(prefs); renderReminderUI();
  // Only say it is on if the server really saved it. A reminder that looks on but was never saved is silent failure.
  const saved = await doReminderSync();
  if(saved === false){
    prefs.on = false; setReminderPrefs(prefs); renderReminderUI();
    toast("Couldn't save your reminder. Check your internet and try again.", 4500);
    return;
  }
  trackEvent("cook_reminder_on", { time: prefs.time });
  toast("Reminder on for "+remTimeLabel(prefs.time)+" ✓");
}
function saveReminderTime(v){
  // Only a whole hour (HH:00) is accepted, because reminders go out on the hour; otherwise keep the old time.
  if(!/^([01]\d|2[0-3]):00$/.test(v||"")){ renderReminderUI(); toast("Pick an hour, for example 7:00 AM."); return; }
  const prefs = getReminderPrefs(); prefs.time = v; setReminderPrefs(prefs); renderReminderUI();
  doReminderSync();
  toast(prefs.on ? "Reminder set for "+remTimeLabel(v)+" ✓" : "Time saved: "+remTimeLabel(v)+". Now tap Turn on reminder.", 3500);
}
// Called from savePlanState() on every plan change; waits for edits to settle.
let _remSyncTimer = null;
function syncPlanForReminders(){
  clearTimeout(_remSyncTimer);
  _remSyncTimer = setTimeout(doReminderSync, 1500);
}
async function doReminderSync(){
  try {
    if(typeof isUS==="function" && isUS()) return;
    if(!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification==="undefined") return;
    if(Notification.permission!=="granted") return;
    const prefs = getReminderPrefs();
    // Nothing to do (and nothing to switch off) if it was never turned on here.
    if(!prefs.on && !localStorage.getItem("vaara_rem_synced")) return;
    const registration = await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.getSubscription();
    if(!sub) return;
    const days = plan.map((d,i)=>{
      const dt = new Date(startDate); dt.setDate(dt.getDate()+i);
      const ds=localDateStr(dt);
      return { date: ds, bfast: (d&&d.bfastName)||"", lunch: (d&&d.lunch)||"", dinner: (d&&d.dinner)||"", veg: approvedVegFor(ds, d) };
    });
    const res = await fetch("/.netlify/functions/push-plan-sync", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ email: profile.email||null, endpoint: sub.endpoint, reminder: { on: prefs.on, time: prefs.time }, days }),
    });
    if(res.ok){
      if(prefs.on) localStorage.setItem("vaara_rem_synced","1"); else localStorage.removeItem("vaara_rem_synced");
      return true;
    }
    trackEvent("js_error", { message: "Reminder sync failed: HTTP "+res.status, screen: currentScreenLabel() });
    return false;
  } catch(e) { return false; /* best effort; the next plan change tries again */ }
}
// Opens Send to Cook on "Just today", ready to send. Used when someone taps
// the reminder notification (via ?open=cook or a message from the service
// worker when the app is already open).
function openCookFromReminder(){
  if(typeof isUS==="function" && isUS()) return;
  switchTab("cook");
  cookFormat = "today";
  document.querySelectorAll("#cook-india .chips .chip[data-val]").forEach(c=>c.classList.toggle("on", c.dataset.val==="today"));
  renderCook();
  trackEvent("cook_reminder_opened");
}
// Arrived from a cook message footer (?r=cook): count it once and remember it
// for the first plan. Runs for everyone, including first-time visitors who
// never reach launchApp(). Deferred a tick so the whole script has loaded.
function captureReferral(){
  try {
    const params = new URLSearchParams(location.search);
    if(params.get("r")!=="cook") return;
    try{ if(!localStorage.getItem("vaara_ref")) localStorage.setItem("vaara_ref","cook_message"); }catch(e){}
    trackEvent("referral_visit", { source: "cook_message" });
    params.delete("r");
    history.replaceState(null, "", location.pathname + (params.toString() ? "?"+params.toString() : ""));
  } catch(e) {}
}
setTimeout(captureReferral, 0);
function handleOpenParam(){
  try {
    const params = new URLSearchParams(location.search);

    if(params.get("open")!=="cook") return;
    params.delete("open");
    history.replaceState(null, "", location.pathname + (params.toString() ? "?"+params.toString() : ""));
    openCookFromReminder();
  } catch(e) {}
}
if("serviceWorker" in navigator){
  navigator.serviceWorker.addEventListener("message", (e)=>{
    const d = e.data || {};
    if(d.type==="notification-click" && typeof d.url==="string" && d.url.indexOf("open=cook")!==-1) openCookFromReminder();
  });
}

