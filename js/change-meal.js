// Vaara — change-meal.js
// "Change this": say what you want for one meal, in your own words (typed or spoken), for example
// "rice based", "I have leftover dal", "something light". Vaara finds ONE real dish for that meal,
// and the person accepts it or asks for another. Nothing changes until they tap Use this.
// Protein is a suggestion here, never a blocker: an accepted dish is marked "custom" and the day's
// numbers are simply recalculated. Their own exclusions and diet are still enforced (isEligible).
const CM_MEALS = { bfastName: "breakfast", lunch: "lunch", dinner: "dinner" };

function cmEsc(s){ return String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

function startChange(di, field){
  if(!plan[di] || plan[di].locked || !CM_MEALS[field]) return;
  editingCell=null; copyingCell=null;
  changingCell={ d:di, f:field, text:"", option:"", why:"", shown:[], busy:false, msg:"" };
  renderPlan();
  const el=document.getElementById("cm-input"); if(el) el.focus();
}
function cancelChange(){ changingCell=null; renderPlan(); }
function cmInput(v){ if(changingCell) changingCell.text=v; }

// The panel that replaces the meal's normal row while "Change this" is open.
function changeMealHtml(mtTag, di, field, val){
  const c=changingCell;
  const meal=CM_MEALS[field];
  const found = c.option
    ? `<div style="margin-top:10px;padding:10px 12px;background:var(--accent-light,#EEF3E2);border-radius:10px">
         <div style="font-size:15px;font-weight:700;color:var(--ink)">${cmEsc(c.option)}</div>
         ${c.why?`<div style="font-size:12px;color:var(--ink-soft);margin-top:3px;line-height:1.45">${cmEsc(c.why)}</div>`:""}
         <div style="display:flex;gap:8px;margin-top:10px">
           <button type="button" onclick="useChange()" style="flex:1;padding:11px;border:0;border-radius:10px;background:var(--accent);color:#fff;font-size:14px;font-weight:700;font-family:inherit;cursor:pointer">Use this</button>
           <button type="button" onclick="findChange()" style="flex:1;padding:11px;border:1px solid var(--accent);border-radius:10px;background:#fff;color:var(--accent);font-size:14px;font-weight:700;font-family:inherit;cursor:pointer">Try another</button>
         </div>
       </div>` : "";
  return `<div class="mb"><div class="mt">${mtTag}</div>
    <div style="padding:4px 0 2px">
      <div style="font-size:11px;color:var(--ink-faint);margin-bottom:6px">Now: ${cmEsc(val)}</div>
      <div style="display:flex;gap:6px">
        <input id="cm-input" type="text" value="${cmEsc(c.text)}" oninput="cmInput(this.value)" onkeydown="if(event.key==='Enter')findChange()" placeholder="e.g. rice based, I have leftover dal, something light" style="flex:1;min-width:0;padding:11px 12px;border:1px solid var(--accent);border-radius:10px;font-size:16px;font-family:inherit">
        <button type="button" id="cm-mic" onclick="cmVoice()" title="Speak instead of typing" aria-label="Speak instead of typing" style="padding:0 13px;background:#fff;border:1px solid var(--accent);border-radius:10px;cursor:pointer;font-size:18px">🎤</button>
      </div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <button type="button" onclick="findChange()" ${c.busy?"disabled":""} style="flex:1;padding:11px;border:0;border-radius:10px;background:var(--accent);color:#fff;font-size:14px;font-weight:700;font-family:inherit;cursor:pointer;${c.busy?"opacity:.6":""}">${c.busy?"Finding...":"Find a "+meal}</button>
        <button type="button" onclick="cancelChange()" style="padding:11px 16px;border:1px solid var(--border);border-radius:10px;background:#fff;color:var(--ink-soft);font-size:14px;font-family:inherit;cursor:pointer">Cancel</button>
      </div>
      ${c.msg?`<div role="status" style="font-size:12px;color:#92400E;margin-top:8px;line-height:1.45">${cmEsc(c.msg)}</div>`:""}
      ${found}
    </div></div>`;
}

// Speak instead of typing. Fills the box and does NOT submit: a misheard word should be seen first.
function cmVoice(){
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SR){ toast("Voice isn't supported on this browser. Please type it."); return; }
  const r=new SR(); r.lang="en-IN"; r.interimResults=false; r.maxAlternatives=1;
  const mic=document.getElementById("cm-mic"); if(mic){ mic.disabled=true; mic.textContent="…"; }
  const done=()=>{ const m=document.getElementById("cm-mic"); if(m){ m.disabled=false; m.textContent="🎤"; } };
  r.onresult=(e)=>{
    const t=e.results[0][0].transcript;
    if(changingCell) changingCell.text=t;
    const el=document.getElementById("cm-input"); if(el) el.value=t;
    trackEvent("voice_input_used",{feature:"change_meal"});
  };
  r.onerror=(e)=>{ if(e.error!=="no-speech"&&e.error!=="aborted"){ trackEvent("voice_input_failed",{error:e.error}); toast("Couldn't catch that. Try again or type it."); } };
  r.onend=done;
  try{ r.start(); }catch(e){ done(); }
}

async function findChange(){
  const c=changingCell; if(!c||c.busy) return;
  const text=(c.text||"").trim();
  if(!text){ c.msg="Tell me what you want first, for example: rice based."; renderPlan(); return; }
  c.busy=true; c.msg=""; renderPlan();
  const meal=CM_MEALS[c.f], current=plan[c.d]?plan[c.d][c.f]:"";
  // Never offer the dish already there, or one already offered in this box. Her own exclusions go too.
  const avoid=[...(profile.avoid||[]), current, ...c.shown].filter(Boolean);
  let dish="", why="", failed=false;
  try{
    const householdContext=await fetchHouseholdContext();
    const res=await fetch("/.netlify/functions/surprise",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      prompt:"For "+meal+": "+text, diet:profile.diet||"eggetarian", cuisine:(profile.cuisine&&profile.cuisine[0])||"south indian",
      mode:"craving", householdContext, avoid })});
    if(!res.ok) throw new Error("HTTP "+res.status);
    const data=await res.json(); dish=(data&&data.dish||"").trim(); why=(data&&data.why||"").trim();
  }catch(e){ failed=true; }
  if(changingCell!==c) return; // cancelled while waiting
  c.busy=false;
  if(failed||!dish){ c.msg="Couldn't find one just now. Try again in a moment."; }
  else if(!isEligible(dish)){ c.shown.push(dish); c.option=""; c.msg='"'+dish+'" breaks your diet or exclusions, so I skipped it. Tap Find again.'; }
  else { c.shown.push(dish); c.option=dish; c.why=why; }
  trackEvent("change_meal_asked",{meal});
  renderPlan();
}

function useChange(){
  const c=changingCell; if(!c||!c.option) return;
  const day=plan[c.d]; if(!day||day.locked){ cancelChange(); return; }
  const old=day[c.f], dish=c.option;
  if(c.f==="bfastName"){ day.bfastName=dish; day.bfastProtein="custom"; }
  else if(c.f==="lunch"){ day.lunch=dish; }
  else if(c.f==="dinner"){ day.dinner=dish; day.dinnerProtein="custom"; day.dinnerProteinG=lunchAnchorG(dish); day.dinnerIsLeftover=false; }
  deriveDayNutrition(day);
  if(old&&old.trim()!==dish.trim()) recordHouseholdSignal(old,"swapped");
  changingCell=null;
  renderPlan();renderShopping();renderCook();savePlanState();
  trackEvent("change_meal_used",{meal:CM_MEALS[c.f]});
  toast('Changed to "'+dish+'"');
}
