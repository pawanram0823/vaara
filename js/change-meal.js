// Vaara — change-meal.js
// Two ways to say what you want instead of the planned meal, in your own words (typed or spoken):
//  1. "Change this" on a single meal row.
//  2. The day box at the bottom of every day's card: "Want to eat something else today?". Pick the
//     meal (or just say it: "dinner, I have leftover rice"), and it works for any day, not just today.
// Vaara finds ONE real dish, and the person accepts it or asks for another. Nothing changes until they
// tap Use this. Protein is a suggestion here, never a blocker: an accepted dish is marked "custom" and
// the day's numbers are simply recalculated. Their own exclusions and diet are still enforced (isEligible).
const CM_MEALS = { bfastName: "breakfast", lunch: "lunch", dinner: "dinner" };
const CM_ORDER = ["bfastName", "lunch", "dinner"];
let dayBox = null; // the one open day box: { d, meal, text, have:[keys], option, why, shown, busy, msg }
let cookNotice = null; // after a change to today or tomorrow: { d, field, dish, old, staleVeg }

// Languages for speaking and typing. The screen stays in English; this drives the microphone, the example
// lines, the pantry names, and the language of the one-line reason that comes back. Dish names stay English.
const CM_LANGS = {
  en: { code: "en-IN", short: "EN" },
  hi: { code: "hi-IN", short: "हिन्दी" },
  kn: { code: "kn-IN", short: "ಕನ್ನಡ" },
  ta: { code: "ta-IN", short: "தமிழ்" },
};
const CM_EXAMPLES = {
  en: ["I have leftover rice", "Feel like continental", "No energy, keep it light"],
  hi: ["चावल बचे हैं", "कुछ कॉन्टिनेंटल खाने का मन है", "थकान है, कुछ हल्का चाहिए"],
  kn: ["ಅನ್ನ ಉಳಿದಿದೆ", "ಕಾಂಟಿನೆಂಟಲ್ ತಿನ್ನಬೇಕೆನಿಸಿದೆ", "ಸುಸ್ತಾಗಿದೆ, ಹಗುರವಾದದ್ದು ಬೇಕು"],
  ta: ["சாதம் மீதம் இருக்கு", "கான்டினென்டல் சாப்பிடணும் போல இருக்கு", "சோர்வா இருக்கு, லேசா ஏதாவது"],
};
// What's at home. The English name is what is sent; the local name is only for reading.
const CM_PANTRY = [
  { k: "rice", en: "Rice", hi: "चावल", kn: "ಅನ್ನ", ta: "சாதம்" },
  { k: "curd", en: "Curd", hi: "दही", kn: "ಮೊಸರು", ta: "தயிர்" },
  { k: "dal", en: "Dal", hi: "दाल", kn: "ಬೇಳೆ", ta: "பருப்பு" },
  { k: "atta", en: "Atta", hi: "आटा", kn: "ಗೋಧಿ ಹಿಟ್ಟು", ta: "கோதுமை மாவு" },
  { k: "idli batter", en: "Idli batter", hi: "इडली का घोल", kn: "ಇಡ್ಲಿ ಹಿಟ್ಟು", ta: "இட்லி மாவு" },
  { k: "poha", en: "Poha", hi: "पोहा", kn: "ಅವಲಕ್ಕಿ", ta: "அவல்" },
  { k: "bread", en: "Bread", hi: "ब्रेड", kn: "ಬ್ರೆಡ್", ta: "பிரெட்" },
  { k: "potato", en: "Potato", hi: "आलू", kn: "ಆಲೂಗಡ್ಡೆ", ta: "உருளைக்கிழங்கு" },
  { k: "vegetables", en: "Vegetables", hi: "सब्ज़ियाँ", kn: "ತರಕಾರಿ", ta: "காய்கறி" },
  { k: "milk", en: "Milk", hi: "दूध", kn: "ಹಾಲು", ta: "பால்" },
  { k: "eggs", en: "Eggs", hi: "अंडे", kn: "ಮೊಟ್ಟೆ", ta: "முட்டை" },
  { k: "paneer", en: "Paneer", hi: "पनीर", kn: "ಪನೀರ್", ta: "பனீர்" },
];
function cmLang(){
  let k="en"; try{ k=localStorage.getItem("vaara_voice_lang")||"en"; }catch(e){}
  return CM_LANGS[k]?k:"en";
}
// Only items this person's diet and exclusions allow: a vegetarian is never offered Eggs.
function cmPantry(){
  return CM_PANTRY.filter(p=>{ try{ return isEligible(p.en); }catch(e){ return true; } });
}

function cmEsc(s){ return String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

// Ask for ONE dish for this meal. Never offers the dish already there, or one already offered in this
// box. Their own exclusions go too. Returns { dish, why, failed }.
async function cmAsk(c, field, text, have){
  const meal=CM_MEALS[field], current=plan[c.d]?plan[c.d][field]:"";
  const avoid=[...(profile.avoid||[]), current, ...c.shown].filter(Boolean);
  // What is at home goes in as plain words the generator can use up. Nothing is added when nothing is ticked.
  const home=(have&&have.length)?(" I have at home: "+have.join(", ")+"."):"";
  const wanted=text||(home?"What can I make with what I have?":"");
  let dish="", why="", failed=false;
  try{
    const householdContext=await fetchHouseholdContext();
    const res=await fetch("/.netlify/functions/surprise",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      prompt:"For "+meal+": "+wanted+home, diet:profile.diet||"eggetarian", cuisine:(profile.cuisine&&profile.cuisine[0])||"south indian",
      mode:"craving", householdContext, avoid, lang:cmLang() })});
    if(!res.ok) throw new Error("HTTP "+res.status);
    const data=await res.json(); dish=(data&&data.dish||"").trim(); why=(data&&data.why||"").trim();
  }catch(e){ failed=true; }
  return { dish, why, failed };
}

// Put the accepted dish into the plan and refresh everything that depends on it.
function cmApply(di, field, dish){
  const day=plan[di]; if(!day||day.locked) return false;
  const old=day[field];
  // Was a vegetable list already approved for this day? Changing a dish makes it stale (see approvedVegFor).
  let hadVeg=false;
  try{ const ds=cmDateStr(di); hadVeg=!!(profile.cook&&profile.cook.veg&&profile.cook.veg[ds]&&profile.cook.veg[ds].length); }catch(e){}
  if(field==="bfastName"){ day.bfastName=dish; day.bfastProtein="custom"; }
  else if(field==="lunch"){ day.lunch=dish; }
  else if(field==="dinner"){ day.dinner=dish; day.dinnerProtein="custom"; day.dinnerProteinG=lunchAnchorG(dish); day.dinnerIsLeftover=false; }
  deriveDayNutrition(day);
  if(old&&old.trim()!==dish.trim()) recordHouseholdSignal(old,"swapped");
  cookNotice=cmShouldTellCook(di)?{ d:di, field, dish, old:old||"", staleVeg:hadVeg }:null;
  renderPlan();renderShopping();renderCook();savePlanState();
  toast('Changed to "'+dish+'"');
  return true;
}

// ───────── Telling the cook ─────────
// A change only matters to the cook if it is for today or tomorrow, and only if there is a cook to tell.
function cmDateStr(di){
  const dt=new Date(startDate); dt.setDate(dt.getDate()+di);
  return dt.getFullYear()+"-"+String(dt.getMonth()+1).padStart(2,"0")+"-"+String(dt.getDate()).padStart(2,"0");
}
function cmDaysFromToday(di){
  const dt=new Date(startDate); dt.setHours(0,0,0,0); dt.setDate(dt.getDate()+di);
  const t=new Date(); t.setHours(0,0,0,0);
  return Math.round((dt-t)/86400000);
}
function cmShouldTellCook(di){
  const n=cmDaysFromToday(di); if(n<0||n>1) return false;
  let hasPhone=false; try{ hasPhone=!!localStorage.getItem("vaara_cook_phone"); }catch(e){}
  const hasCook=hasPhone||!!(profile.cook&&Object.keys(profile.cook).length);
  return hasCook;
}
const CM_WEEKDAYS = {
  english:['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'],
  hindi:['सोमवार','मंगलवार','बुधवार','गुरुवार','शुक्रवार','शनिवार','रविवार'],
  kannada:['ಸೋಮವಾರ','ಮಂಗಳವಾರ','ಬುಧವಾರ','ಗುರುವಾರ','ಶುಕ್ರವಾರ','ಶನಿವಾರ','ಭಾನುವಾರ'],
  tamil:['திங்கள்','செவ்வாய்','புதன்','வியாழன்','வெள்ளி','சனி','ஞாயிறு'],
};
const CM_MEAL_WORDS = {
  english:{ bfastName:"breakfast", lunch:"lunch", dinner:"dinner" },
  hindi:{ bfastName:"नाश्ते", lunch:"दोपहर के खाने", dinner:"रात के खाने" },
  kannada:{ bfastName:"ತಿಂಡಿ", lunch:"ಮಧ್ಯಾಹ್ನದ ಊಟ", dinner:"ರಾತ್ರಿಯ ಊಟ" },
  tamil:{ bfastName:"காலை உணவு", lunch:"மதிய உணவு", dinner:"இரவு உணவு" },
};
// The short message to the cook, in the cook's language. Dish names are left as they are in the plan.
function cmCookMessage(n, lang){
  const L=CM_WEEKDAYS[lang]?lang:"english";
  const dt=new Date(startDate); dt.setDate(dt.getDate()+n.d);
  const months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const day=CM_WEEKDAYS[L][(dt.getDay()+6)%7]+" "+dt.getDate()+" "+months[dt.getMonth()];
  const meal=CM_MEAL_WORDS[L][n.field];
  const old=n.old?String(n.old):"";
  if(L==="hindi") return day+" के "+meal+" में बदलाव"+(old?": "+old+" की जगह ":": ")+n.dish+" बनाइए।";
  if(L==="kannada") return day+" "+meal+" ಬದಲಾವಣೆ"+(old?": "+old+" ಬದಲು ":": ")+n.dish+" ಮಾಡಿ.";
  if(L==="tamil") return day+" "+meal+" மாற்றம்"+(old?": "+old+" பதிலாக ":": ")+n.dish+" செய்யுங்கள்.";
  return "Change for "+day+" "+meal+": please make "+n.dish+(old?" instead of "+old:"")+".";
}
function tellCookChange(){
  const n=cookNotice; if(!n) return;
  const msg=cmCookMessage(n, typeof cookLang==="string"?cookLang:"english");
  let phone=""; try{ phone=(localStorage.getItem("vaara_cook_phone")||"").replace(/\D/g,""); }catch(e){}
  const url=phone?("https://wa.me/"+phone+"?text="+encodeURIComponent(msg)):("https://wa.me/?text="+encodeURIComponent(msg));
  cookNotice=null; renderPlan();
  window.open(url,"_blank");
  trackEvent("cook_change_sent",{meal:CM_MEALS[n.field]});
}
function dismissCookNotice(){ cookNotice=null; renderPlan(); }
function cookNoticeHtml(di){
  const n=cookNotice; if(!n||n.d!==di) return "";
  return `<div role="status" style="margin:4px 0 10px;padding:12px;border:1.5px solid var(--accent);border-radius:14px;background:var(--accent-light,#EEF3E2)">
    <div style="font-size:14px;font-weight:700;color:var(--ink)">${cmEsc(CM_MEALS[n.field][0].toUpperCase()+CM_MEALS[n.field].slice(1))} changed to ${cmEsc(n.dish)}</div>
    <div style="font-size:13px;color:var(--ink-soft);margin-top:2px;line-height:1.5">Your cook doesn't know yet.</div>
    ${n.staleVeg?`<div style="font-size:12px;color:#92400E;margin-top:6px;line-height:1.45">The vegetables list you approved for this day no longer matches. Update it in Send to Cook.</div>`:""}
    <div style="display:flex;gap:8px;margin-top:10px">
      <button type="button" onclick="tellCookChange()" style="flex:1;min-height:44px;padding:10px;border:0;border-radius:10px;background:var(--accent);color:#fff;font-size:14px;font-weight:700;font-family:inherit;cursor:pointer">Tell my cook on WhatsApp</button>
      <button type="button" onclick="dismissCookNotice()" style="min-height:44px;padding:10px 16px;border:1px solid var(--border);border-radius:10px;background:#fff;color:var(--ink-soft);font-size:14px;font-family:inherit;cursor:pointer">Not now</button>
    </div>
  </div>`;
}

// ───────── 1. "Change this" on one meal row ─────────
function startChange(di, field){
  if(!plan[di] || plan[di].locked || !CM_MEALS[field]) return;
  editingCell=null; copyingCell=null; dayBox=null;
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
// kind "day" fills the day box; otherwise the single-meal "Change this" box.
function cmVoice(kind){
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SR){ toast("Voice isn't supported on this browser. Please type it."); return; }
  const isDay=kind==="day";
  const micId=isDay?"dbx-mic":"cm-mic", inId=isDay?"dbx-input":"cm-input";
  const r=new SR(); r.lang=CM_LANGS[cmLang()].code; r.interimResults=false; r.maxAlternatives=1;
  const mic=document.getElementById(micId); if(mic){ mic.disabled=true; mic.textContent="…"; }
  const done=()=>{ const m=document.getElementById(micId); if(m){ m.disabled=false; m.textContent="🎤"; } };
  r.onresult=(e)=>{
    const t=e.results[0][0].transcript;
    if(isDay){ if(dayBox) dayBox.text=t; } else if(changingCell) changingCell.text=t;
    const el=document.getElementById(inId); if(el) el.value=t;
    trackEvent("voice_input_used",{feature:isDay?"day_box":"change_meal"});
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
  const meal=CM_MEALS[c.f];
  const { dish, why, failed }=await cmAsk(c, c.f, text);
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
  const field=c.f, dish=c.option;
  changingCell=null;
  cmApply(c.d, field, dish);
  trackEvent("change_meal_used",{meal:CM_MEALS[field]});
}

// ───────── 2. The day box on every day's card ─────────
// Which meals on this day can be changed (planned, not "Out / Flexible").
function dbxFields(di){
  const d=plan[di]; if(!d||d.locked) return [];
  return CM_ORDER.filter(f=>d[f]&&String(d[f]).trim()&&d[f]!=="Out / Flexible");
}
// "dinner" / "for lunch" / "tonight" in what they typed beats the chip they last picked.
function dbxMealFromText(text){
  const t=String(text||"").toLowerCase();
  if(/\b(breakfast|brekkie|morning)\b/.test(t)) return "bfastName";
  if(/\blunch\b/.test(t)) return "lunch";
  if(/\b(dinner|supper|tonight)\b/.test(t)) return "dinner";
  // Hindi, Kannada and Tamil: plain substring checks, because \b does not work on these scripts.
  const has=(words)=>words.some(w=>t.includes(w));
  if(has(["नाश्ता","नाश्ते","सुबह","ब्रेकफास्ट","ತಿಂಡಿ","ಬೆಳಗ್ಗೆ","ಬೆಳಿಗ್ಗೆ","காலை"])) return "bfastName";
  if(has(["दोपहर","लंच","ಮಧ್ಯಾಹ್ನ","ಲಂಚ್","மதிய","மத்தியான","லஞ்ச்"])) return "lunch";
  if(has(["रात","डिनर","ರಾತ್ರಿ","ಡಿನ್ನರ್","இரவு","டின்னர்"])) return "dinner";
  return "";
}
function dbxDayLabel(di){
  const dt=new Date(startDate); dt.setDate(dt.getDate()+di);
  if(dt.toDateString()===new Date().toDateString()) return "today";
  return "on "+dt.toLocaleDateString("en-IN",{weekday:"long"});
}

function openDayBox(di){
  const fields=dbxFields(di); if(!fields.length) return;
  editingCell=null; copyingCell=null; changingCell=null; cookNotice=null;
  // Dinner first: that is the meal people most often want to change on the day.
  dayBox={ d:di, meal:fields.includes("dinner")?"dinner":fields[fields.length-1], text:"", have:[], option:"", why:"", shown:[], busy:false, msg:"" };
  renderPlan();
  trackEvent("day_box_opened",{});
  const el=document.getElementById("dbx-input"); if(el) el.focus();
}
function closeDayBox(){ dayBox=null; renderPlan(); }
function dbxInput(v){ if(dayBox) dayBox.text=v; }
function dbxPickMeal(f){
  if(!dayBox||!CM_MEALS[f]) return;
  dayBox.meal=f; dayBox.option=""; dayBox.why=""; dayBox.shown=[]; dayBox.msg="";
  renderPlan();
}
function dbxExample(i){
  const list=CM_EXAMPLES[cmLang()];
  if(!dayBox||!list||!list[i]) return;
  dayBox.text=list[i]; dayBox.msg="";
  renderPlan();
  const el=document.getElementById("dbx-input"); if(el) el.focus();
}
function dbxSetLang(k){
  if(!CM_LANGS[k]) return;
  try{ localStorage.setItem("vaara_voice_lang",k); }catch(e){}
  renderPlan();
}
function dbxToggleHave(k){
  if(!dayBox) return;
  const i=dayBox.have.indexOf(k);
  if(i>=0) dayBox.have.splice(i,1); else dayBox.have.push(k);
  dayBox.option=""; dayBox.why=""; dayBox.msg="";
  renderPlan();
}

// The box itself. Closed it is a full-width bar; open it is the whole input.
function dayBoxHtml(di){
  const fields=dbxFields(di); if(!fields.length) return "";
  const when=dbxDayLabel(di);
  const c=(dayBox&&dayBox.d===di)?dayBox:null;
  if(!c){
    return cookNoticeHtml(di)+`<button type="button" onclick="openDayBox(${di})" style="width:100%;text-align:left;margin:4px 0 10px;padding:12px 14px;border:1.5px solid var(--accent);border-radius:12px;background:#fff;font-family:inherit;cursor:pointer">
      <div style="font-size:14px;font-weight:700;color:var(--accent-dark,#425A16)">Want to eat something else ${cmEsc(when)}?</div>
      <div style="font-size:12px;color:var(--ink-soft);margin-top:2px">Tell me what you have at home or what you feel like.</div>
    </button>`;
  }
  const lk=cmLang();
  const langRow=Object.keys(CM_LANGS).map(k=>{
    const on=k===lk;
    return `<button type="button" onclick="dbxSetLang('${k}')" aria-pressed="${on}" style="padding:5px 10px;border-radius:8px;font-size:13px;font-family:inherit;cursor:pointer;border:1px solid ${on?"var(--accent)":"var(--border)"};background:${on?"var(--accent-light,#EEF3E2)":"#fff"};color:${on?"var(--accent-dark,#425A16)":"var(--ink-soft)"};font-weight:${on?"700":"400"}">${CM_LANGS[k].short}</button>`;
  }).join("");
  const pantry=cmPantry().map(p=>{
    const on=c.have.includes(p.en);
    const local=lk!=="en"&&p[lk]?` · ${p[lk]}`:"";
    return `<button type="button" onclick="dbxToggleHave('${p.en}')" aria-pressed="${on}" style="padding:7px 12px;border-radius:999px;font-size:13px;font-family:inherit;cursor:pointer;border:1px solid ${on?"var(--accent)":"var(--border)"};background:${on?"var(--accent-light,#EEF3E2)":"#fff"};color:${on?"var(--accent-dark,#425A16)":"var(--ink-soft)"};font-weight:${on?"700":"400"}">${on?"✓ ":""}${cmEsc(p.en)}${cmEsc(local)}</button>`;
  }).join("");
  const meal=CM_MEALS[c.meal];
  const chips=fields.map(f=>{
    const on=f===c.meal;
    return `<button type="button" onclick="dbxPickMeal('${f}')" aria-pressed="${on}" style="padding:7px 13px;border-radius:999px;font-size:13px;font-family:inherit;cursor:pointer;border:1px solid ${on?"var(--accent)":"var(--border)"};background:${on?"var(--accent-light,#EEF3E2)":"#fff"};color:${on?"var(--accent-dark,#425A16)":"var(--ink-soft)"};font-weight:${on?"700":"400"}">${CM_MEALS[f][0].toUpperCase()+CM_MEALS[f].slice(1)}</button>`;
  }).join("");
  const examples=(CM_EXAMPLES[lk]||CM_EXAMPLES.en).map((e,i)=>`<button type="button" onclick="dbxExample(${i})" style="padding:6px 10px;border-radius:8px;border:0;background:var(--border-soft,#F3F1EA);color:var(--ink);font-size:13px;font-family:inherit;cursor:pointer">${cmEsc(e)}</button>`).join("");
  const current=plan[di]?plan[di][c.meal]:"";
  const found = c.option
    ? `<div style="margin-top:12px;padding:12px;background:var(--accent-light,#EEF3E2);border-radius:12px">
         <div style="font-size:12px;color:var(--accent-dark,#425A16);margin-bottom:2px">Instead of ${cmEsc(current)}</div>
         <div style="font-size:16px;font-weight:700;color:var(--ink)">${cmEsc(c.option)}</div>
         ${c.why?`<div style="font-size:13px;color:var(--accent-dark,#425A16);margin-top:4px;line-height:1.5">${cmEsc(c.why)}</div>`:""}
         <div style="display:flex;gap:8px;margin-top:12px">
           <button type="button" onclick="useDayBox()" style="flex:1;min-height:44px;padding:10px;border:0;border-radius:10px;background:var(--accent);color:#fff;font-size:14px;font-weight:700;font-family:inherit;cursor:pointer">Use this for ${meal}</button>
           <button type="button" onclick="findDayBox()" style="flex:1;min-height:44px;padding:10px;border:1px solid var(--accent);border-radius:10px;background:#fff;color:var(--accent);font-size:14px;font-weight:700;font-family:inherit;cursor:pointer">Try another</button>
         </div>
       </div>` : "";
  return `<div style="margin:4px 0 10px;padding:12px;border:1.5px solid var(--accent);border-radius:14px;background:#fff">
    <div style="font-size:15px;font-weight:700;color:var(--accent-dark,#425A16)">Want to eat something else ${cmEsc(when)}?</div>
    <div style="font-size:13px;color:var(--ink-soft);margin:2px 0 10px">Tell me what you have at home or what you feel like.</div>
    <div style="display:flex;gap:6px">
      <input id="dbx-input" type="text" value="${cmEsc(c.text)}" oninput="dbxInput(this.value)" onkeydown="if(event.key==='Enter')findDayBox()" placeholder="e.g. I have leftover rice" style="flex:1;min-width:0;min-height:44px;padding:0 12px;border:1px solid var(--accent);border-radius:10px;font-size:16px;font-family:inherit">
      <button type="button" id="dbx-mic" onclick="cmVoice('day')" title="Speak instead of typing" aria-label="Speak instead of typing" style="min-width:46px;min-height:44px;background:#fff;border:1px solid var(--accent);border-radius:10px;cursor:pointer;font-size:18px">🎤</button>
    </div>
    <div style="font-size:12px;color:var(--ink-faint);margin:10px 0 6px">Speak or type in</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">${langRow}</div>
    <div style="font-size:12px;color:var(--ink-faint);margin:10px 0 6px">For which meal</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">${chips}</div>
    <div style="font-size:12px;color:var(--ink-faint);margin:10px 0 6px">What's at home (tap what you have)</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">${pantry}</div>
    <div style="font-size:12px;color:var(--ink-faint);margin:10px 0 6px">Or tap an example</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">${examples}</div>
    <div style="display:flex;gap:8px;margin-top:12px">
      <button type="button" onclick="findDayBox()" ${c.busy?"disabled":""} style="flex:1;min-height:44px;padding:10px;border:0;border-radius:10px;background:var(--accent);color:#fff;font-size:14px;font-weight:700;font-family:inherit;cursor:pointer;${c.busy?"opacity:.6":""}">${c.busy?"Finding...":"Find a "+meal}</button>
      <button type="button" onclick="closeDayBox()" style="min-height:44px;padding:10px 16px;border:1px solid var(--border);border-radius:10px;background:#fff;color:var(--ink-soft);font-size:14px;font-family:inherit;cursor:pointer">Cancel</button>
    </div>
    ${c.msg?`<div role="status" style="font-size:12px;color:#92400E;margin-top:8px;line-height:1.45">${cmEsc(c.msg)}</div>`:""}
    ${found}
    <div style="font-size:11px;color:var(--ink-faint);margin-top:10px;line-height:1.5">Nothing changes until you tap Use this. Your diet and exclusions still apply.</div>
  </div>`;
}

async function findDayBox(){
  const c=dayBox; if(!c||c.busy) return;
  const text=(c.text||"").trim();
  if(!text&&!c.have.length){ c.msg="Tell me what you have or what you feel like first, for example: I have leftover rice."; renderPlan(); return; }
  // Saying the meal in the sentence ("lunch, something light") picks that meal for them.
  const said=text?dbxMealFromText(text):"";
  if(said&&said!==c.meal&&dbxFields(c.d).includes(said)){ c.meal=said; c.shown=[]; c.option=""; c.why=""; }
  c.busy=true; c.msg=""; renderPlan();
  const field=c.meal;
  const { dish, why, failed }=await cmAsk(c, field, text, c.have.slice());
  if(dayBox!==c) return; // closed while waiting
  c.busy=false;
  if(failed||!dish){ c.msg="Couldn't find one just now. Try again in a moment."; }
  else if(!isEligible(dish)){ c.shown.push(dish); c.option=""; c.msg='"'+dish+'" breaks your diet or exclusions, so I skipped it. Tap Find again.'; }
  else { c.shown.push(dish); c.option=dish; c.why=why; }
  trackEvent("day_box_asked",{meal:CM_MEALS[field]});
  renderPlan();
}

function useDayBox(){
  const c=dayBox; if(!c||!c.option) return;
  const day=plan[c.d]; if(!day||day.locked){ closeDayBox(); return; }
  const field=c.meal, dish=c.option;
  dayBox=null;
  cmApply(c.d, field, dish);
  trackEvent("day_box_used",{meal:CM_MEALS[field]});
}
