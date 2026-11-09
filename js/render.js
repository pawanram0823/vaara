// Vaara — render.js
// ═══════ RENDER PLAN ═══════
function renderPlan(){
  const month=startDate.getMonth();
  const dates=getWeekDates();
  const veggies=getSeasonal(profile.city,month);
  const seasonRow=document.getElementById("season-row");
  const wnEl=document.getElementById("week-note-input");
  if(wnEl && wnEl.value!==weekNote) wnEl.value=weekNote||"";
  // Season applies to everyone (it's just calendar math), even though the
  // seasonal-vegetables text row below is India-specific.
  const sl=month>=2&&month<=5?"SUMMER":month>=6&&month<=9?"MONSOON":"WINTER";
  applySeasonalBackground(sl);
  updateInspirationCount();
  updateImmunityTip(sl);
  // Don't show Indian seasonal info for international users
  if(profile.city==="outside-india"||profile.city==="us"){
    if(seasonRow) seasonRow.innerHTML="";
  } else {
    const sc={SUMMER:"#FEF3C7;color:#92400E",MONSOON:"#DBEAFE;color:#1E40AF",WINTER:"#F3E8FF;color:#6B21A8"}[sl];
    if(seasonRow) seasonRow.innerHTML=`<b>In season:</b> ${veggies.join(", ")}<span class="season-pill" style="background:${sc.split(";")[0].split(":")[1]};${sc.split(";")[1]}">${sl}</span>`;
  }
  let html="";
  const hasTarget=getEffectiveProteinTarget()>0;
  if(!hasTarget){
    html+=`<div class="card" id="protein-target-prompt" style="border:1px solid var(--accent);background:var(--accent-light)">
      <div style="font-weight:700;font-size:14px;margin-bottom:4px">Set your protein target</div>
      <div style="font-size:13px;line-height:1.5;color:var(--ink-soft)">The plan below shows roughly how much protein each day gives. Tell us who eats at home and we'll work out how much your family needs, then plan toward it.</div>
      <button type="button" class="btn-p tap" style="margin-top:10px" onclick="openProteinStep()">Work out our protein</button>
    </div>`;
  }
  for(let i=0;i<7;i++){
    const d=plan[i];if(!d)continue;
    const effectiveTarget=getEffectiveProteinTarget();
    const pct=hasTarget?Math.min(100,Math.round((d.totalProtein||0)/effectiveTarget*100)):0;
    const metTarget=hasTarget&&(d.totalProtein||0)>=effectiveTarget;
    const pcolor=metTarget?"var(--green)":pct>=60?"#D97706":"var(--accent)";
    // Snack is always built as "<fruit> + <other snack>" (see regenAll/generatePlan),
    // so the fruit is reliably the first segment -- surfaced here as its own tag
    // instead of staying folded silently inside the Snack cell, since "there's
    // nothing for fruits" was a real, fair reading of how invisible it was.
    const fruitToday = d.snack ? d.snack.split(" + ")[0] : null;
    // one colour per weekday (see .dow-* in main.css) so a day can be found without reading; Today gets a tag
    const _dt=new Date(startDate);_dt.setDate(_dt.getDate()+i);const isToday=_dt.toDateString()===new Date().toDateString();
    html+=`<div class="card dow-${dates[i].day.toLowerCase()}${d.locked?" locked":""}" id="card-${i}">
      <div class="card-top">
        <div><span class="day-name">${dates[i].day}</span><span class="day-dt">${dates[i].date} ${dates[i].month}</span>${isToday?'<span class="today-tag">Today</span>':""}</div>
        <div class="card-acts">
          <button class="ic" onclick="toggleLock(${i})" style="color:${d.locked?"#D97706":"#CCC"}">${d.locked?"🔒":"🔓"}</button>
          <button class="ic" onclick="regenDay(${i})" ${d.locked?"disabled style='opacity:.3'":""}>↻</button>
        </div>
      </div>
      <div class="meals">
        ${d.bfastName?mCell("Breakfast",i,"bfastName",d.bfastName):""}
        ${d.snack?mCell("Snack",i,"snack",d.snack):""}
        ${d.lunch&&d.lunch.length>0?mCell("Lunch",i,"lunch",d.lunch):""}
        ${d.dinner?mCell("Dinner",i,"dinner",d.dinner):""}
        ${d.proteinAddOns&&d.proteinAddOns.length?d.proteinAddOns.map((a,ai)=>`<div class="mb"><div class="mt">${ai===0?"+ Protein Top-Up":""}</div><div class="mv" style="cursor:default"><span>${a.name}<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#1D4ED8;margin-left:5px;vertical-align:middle" title="Added to hit your protein target"></span></span><span style="font-size:11px;color:#1D4ED8;font-weight:700">+${a.g}g</span></div></div>`).join(""):""}
      </div>
      ${typeof dayBoxHtml==="function"?dayBoxHtml(i):""}
      <div class="ptags">
        ${d.bfastProtein?`<span class="ptag">${d.bfastProtein}</span>`:""}
        ${d.dinnerProtein?`<span class="ptag">${d.dinnerProtein}</span>`:""}
        <span class="ptag" style="background:#EFF6FF;color:#1D4ED8">~${d.totalProtein||0}g protein</span>
        <span class="ptag" style="background:#FEF3C7;color:#92400E" title="Estimate based on dish type, not lab-tested nutrition data">~${d.totalCarb||0}g carbs</span>
        <span class="ptag" style="background:#F3E8FF;color:#6B21A8" title="Estimate based on dish type, not lab-tested nutrition data">~${d.totalFibre||0}g fibre</span>
        ${fruitToday?`<span class="ptag" style="background:var(--green-bg);color:var(--green)">🍊 ${fruitToday}</span>`:""}
        ${d.proteinAddOns&&d.proteinAddOns.length?`<span class="ptag" style="background:#EFF6FF;color:#1D4ED8">includes top-up</span>`:""}
        ${!hasTarget?"":metTarget?`<span class="ptag" style="background:var(--green-bg);color:var(--green)">✓ On target</span>`:pct>=60?`<span class="ptag" style="background:#FEF3C7;color:#92400E">${d.totalProtein||0}g of ${getEffectiveProteinTarget()}g</span>`:""}
      </div>
      <div style="font-size:10px;color:var(--ink-faint);margin-top:6px;margin-bottom:8px">Protein, carbs and fibre are estimates based on dish type, not lab-tested values.</div>
      <div class="pbar">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px">
          <div class="pbar-label">${hasTarget?`${d.totalProtein||0}g of ${effectiveTarget}g${profile.meals.length<3?" (these meals)":""} protein`:`~${d.totalProtein||0}g protein · no target set`}</div>
          ${hasTarget&&!metTarget?`<span class="tap tap-text" style="font-size:10px;color:var(--accent);cursor:pointer;font-weight:600" onclick="surpriseMe('dinner')">+ More protein?</span>`:""}
        </div>
        <div class="pbar-track"><div class="pbar-fill" style="width:${pct}%;background:${pcolor}"></div></div>
        <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:5px;font-size:10px;color:var(--ink-faint)">
          ${profile.meals.includes("breakfast")&&d.bfastName?`<span>B <b style="color:var(--ink-soft)">${d.bfastG||0}g</b></span>`:""}
          ${profile.meals.includes("lunch")&&d.lunch?`<span>L <b style="color:var(--ink-soft)">${d.lunchG||0}g</b></span>`:""}
          ${profile.meals.includes("dinner")&&d.dinner?`<span>D <b style="color:var(--ink-soft)">${d.dinnerG||0}g</b></span>`:""}
          ${profile.meals.includes("snack")&&d.snack?`<span>S <b style="color:var(--ink-soft)">${d.snackG||0}g</b></span>`:""}
        </div>
        <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:3px;font-size:10px;color:var(--ink-faint)" title="Carbs · Fibre estimates, by meal">
          ${profile.meals.includes("breakfast")&&d.bfastName?`<span>B <b style="color:#92400E">${d.bfastCarbG||0}c</b>/<b style="color:#6B21A8">${d.bfastFibreG||0}f</b></span>`:""}
          ${profile.meals.includes("lunch")&&d.lunch?`<span>L <b style="color:#92400E">${d.lunchCarbG||0}c</b>/<b style="color:#6B21A8">${d.lunchFibreG||0}f</b></span>`:""}
          ${profile.meals.includes("dinner")&&d.dinner?`<span>D <b style="color:#92400E">${d.dinnerCarbG||0}c</b>/<b style="color:#6B21A8">${d.dinnerFibreG||0}f</b></span>`:""}
          ${profile.meals.includes("snack")&&d.snack?`<span>S <b style="color:#92400E">${d.snackCarbG||0}c</b>/<b style="color:#6B21A8">${d.snackFibreG||0}f</b></span>`:""}
        </div>
      </div>
    </div>`;
  }
  let blockerBanner="";
  if(planBlockers&&planBlockers.length){
    const names=planBlockers.join(", ");
    blockerBanner=`<div id="plan-blocker" role="alert" style="background:#FEF3C7;border:1px solid #D97706;color:#92400E;border-radius:12px;padding:14px;margin-bottom:12px;font-size:13px;line-height:1.5">
      <b>No ${names} dishes fit your settings.</b> Your exclusions remove every option for ${names}, and Vaara will not serve something you have excluded, so those meals are left empty.
      <div style="margin-top:10px"><button onclick="editSettings()" style="background:var(--accent);color:#fff;border:none;border-radius:8px;padding:10px 14px;font-size:13px;font-weight:700;cursor:pointer;min-height:40px">Change my exclusions</button></div>
    </div>`;
  }
  // V01: custom dishes that break the person's own exclusions/diet are never
  // served. Say so, instead of silently ignoring what they typed.
  const customConflicts=getCustomConflicts();
  if(customConflicts.length){
    const esc=t=>String(t).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    blockerBanner+=`<div id="custom-conflict" role="status" style="background:#FEF3C7;border:1px solid #D97706;color:#92400E;border-radius:12px;padding:14px;margin-bottom:12px;font-size:13px;line-height:1.5">
      <b>Not used:</b> ${customConflicts.map(esc).join(", ")}. ${customConflicts.length>1?"These conflict":"This conflicts"} with your exclusions or diet, so ${customConflicts.length>1?"they were":"it was"} left out of your plan.
    </div>`;
  }
  document.getElementById("cards").innerHTML=blockerBanner+html;
}

function mCell(label,di,field,val){
  const isE=editingCell&&editingCell.d===di&&editingCell.f===field;
  // Colored, irregular "hand-stamped" tag per meal type — real signal (which
  // meal this is), not invented cuisine data. Colors: olive/berry/blue rotate
  // by meal so each card has some of the color variety from the mood boards
  // without claiming per-dish cuisine info the app doesn't actually track.
  const mealTagStyle={
    Breakfast:"background:var(--olive-light,#E8ECE4);color:var(--olive,#3F4B3B);border-radius:10px 3px 10px 3px",
    Lunch:"background:var(--berry-light,#FBEAEC);color:var(--berry,#B33F4E);border-radius:3px 10px 3px 10px",
    Dinner:"background:var(--blue-bg,#EFF6FF);color:var(--blue,#1D4ED8);border-radius:10px 3px 10px 3px",
    Snack:"background:var(--accent-light,#EEF3E2);color:var(--accent,#5C7A29);border-radius:3px 10px 3px 10px",
  }[label]||"background:var(--border-soft);color:var(--ink-faint);border-radius:8px";
  const mtTag=`<span style="display:inline-block;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;padding:2px 9px;margin-bottom:5px;${mealTagStyle}">${label}</span>`;
  if(isE)return`<div class="mb"><div class="mt">${mtTag}</div><div class="er"><input class="ei" id="ei" value="${val.replace(/"/g,"&quot;")}" onkeydown="if(event.key==='Enter')saveEdit()"><button class="eo" onclick="saveEdit()">✓</button></div></div>`;
  // Copy-to-another-date picker: replaces the cell's normal display with a
  // row of tappable day chips while active. There was previously no way to
  // move an edited/AI-given dish to a different date at all.
  const isCopying=copyingCell&&copyingCell.d===di&&copyingCell.f===field;
  if(isCopying){
    const cdates=getWeekDates();
    const chips=cdates.map((dt,idx)=>{
      if(idx===di) return "";
      const dayLocked=plan[idx]&&plan[idx].locked;
      return `<span onclick="${dayLocked?"":"applyCopy("+idx+")"}" style="display:inline-block;font-size:11px;font-weight:700;padding:4px 9px;margin:2px 4px 2px 0;border-radius:8px;cursor:${dayLocked?"default":"pointer"};background:${dayLocked?"#EEE":"var(--accent-light,#EEF3E2)"};color:${dayLocked?"#AAA":"var(--accent,#5C7A29)"}" title="${dayLocked?"Locked":"Copy here"}">${dt.day}${dayLocked?" 🔒":""}</span>`;
    }).join("");
    return `<div class="mb"><div class="mt">${mtTag}</div><div style="padding:4px 0 2px"><div style="font-size:10px;color:var(--ink-faint);margin-bottom:4px">Copy "${val}" to:</div><div>${chips}<span onclick="cancelCopy()" style="display:inline-block;font-size:11px;font-weight:700;padding:4px 9px;margin:2px;border-radius:8px;cursor:pointer;background:#F3F3F3;color:#999">✕ Cancel</span></div></div></div>`;
  }
  if(changingCell&&changingCell.d===di&&changingCell.f===field&&typeof changeMealHtml==="function") return changeMealHtml(mtTag,di,field,val);
  const tooltip=getDishTooltip(val);
  const dot=(label==="Dinner"||label==="Lunch"||label==="Breakfast")?getDietDot(val):"";
  const changedKey = startDate.toISOString().slice(0,10);
  const isChanged = (label==="Dinner"||label==="Lunch"||label==="Breakfast") ? isChangedFromLastWeek(field, val, changedKey) : null;
  const changedBadge = isChanged ? '<span style="display:inline-block;font-size:9px;font-weight:700;color:var(--berry,#B33F4E);background:var(--berry-light,#FBEAEC);padding:1px 7px;border-radius:9px 3px 9px 3px;margin-left:5px;vertical-align:middle;transform:rotate(-2deg)" title="Different from what you had last week">NEW</span>' : "";
  const cuisine=(profile.cuisine&&profile.cuisine[0])||"default";
  const showVideo=(label==="Breakfast"||label==="Lunch"||label==="Dinner")&&val&&val!=="Out / Flexible";
  const safeVal=val.replace(/'/g,"_").replace(/"/g,"_");
  const videoBtn=showVideo?('<span class="tap tap-text" onclick="event.stopPropagation();openVideo(\''+safeVal+'\',\''+cuisine+'\');return false;" style="font-size:11px;color:var(--mustard,#D9A404);cursor:pointer;font-weight:700;white-space:nowrap">🎥 Need a video?</span>'+(getIngredientKey(val)?' <span class="tap tap-text" onclick="event.stopPropagation();addRecipeToGroceryList(\''+safeVal+'\',this);return false;" style="font-size:11px;color:var(--accent,#5C7A29);cursor:pointer;font-weight:700;white-space:nowrap">🛒 Add</span>':'')):"";
  const neverBtn=(label==="Breakfast"||label==="Lunch"||label==="Dinner")&&val&&val!=="Out / Flexible"
    ?`<span class="tap" onclick="event.stopPropagation();neverSuggest('${safeVal}',${di})" style="font-size:10px;color:var(--ink-faint);cursor:pointer;margin-left:4px;flex-shrink:0" title="Never suggest this again">✕</span>`:"";
  const isLocked=plan[di]&&plan[di].locked;
  const mealRefreshBtn=(label==="Breakfast"||label==="Lunch"||label==="Dinner")&&val&&val!=="Out / Flexible"&&!isLocked
    ?`<span class="tap" onclick="event.stopPropagation();regenMeal(${di},'${field}')" style="font-size:11px;color:var(--accent);cursor:pointer;margin-left:6px;flex-shrink:0" title="Refresh just this meal">↻</span>`:"";
  const changeBtn=(label==="Breakfast"||label==="Lunch"||label==="Dinner")&&val&&val!=="Out / Flexible"&&!isLocked
    ?`<span class="tap" onclick="event.stopPropagation();startChange(${di},'${field}')" style="font-size:11px;color:var(--accent);cursor:pointer;margin-left:8px;flex-shrink:0;font-weight:700;white-space:nowrap" title="Tell Vaara what you want instead">Change this</span>`:"";
  const copyBtn=val&&val!=="Out / Flexible"
    ?`<span class="tap" onclick="event.stopPropagation();startCopy(${di},'${field}')" style="font-size:11px;color:var(--ink-faint);cursor:pointer;margin-left:6px;flex-shrink:0" title="Copy this to another day">⧉</span>`:"";
  return`<div class="mb"><div class="mt">${mtTag}</div><div class="mv" onclick="startEdit(${di},'${field}')" style="cursor:pointer;border-radius:6px;transition:background .12s" onmouseenter="this.style.background='var(--accent-light)'" onmouseleave="this.style.background=''"><span>${val}${dot}${changedBadge}</span>${videoBtn}${tooltip}${neverBtn}${mealRefreshBtn}${changeBtn}${copyBtn}</div></div>`;
}

// ═══════ COPY A MEAL TO ANOTHER DAY ═══════
// Previously there was no way to move a dish (AI-given or hand-edited) to a
// different date — you could only edit it in place or regenerate it away.
function startCopy(di,field){ copyingCell={d:di,f:field}; editingCell=null; renderPlan(); }
function cancelCopy(){ copyingCell=null; renderPlan(); }
function applyCopy(targetIdx){
  if(!copyingCell) return;
  const di=copyingCell.d, field=copyingCell.f;
  const src=plan[di], target=plan[targetIdx];
  if(!src||!target){ copyingCell=null; renderPlan(); return; }
  if(target.locked){ toast("That day is locked — unlock it first."); copyingCell=null; renderPlan(); return; }
  if(field==="bfastName"){ target.bfastName=src.bfastName; target.bfastProtein=src.bfastProtein; }
  else if(field==="lunch"){ target.lunch=src.lunch; }
  else if(field==="dinner"){ target.dinner=src.dinner; target.dinnerProtein=src.dinnerProtein; target.dinnerProteinG=src.dinnerProteinG; }
  else if(field==="snack"){ target.snack=src.snack; }
  deriveDayNutrition(target);
  copyingCell=null;
  renderPlan();renderShopping();renderCook();savePlanState();
  const dt=getWeekDates()[targetIdx];
  toast(`Copied to ${dt?dt.day:"that day"}`);
}

// ═══════ WEEKLY "WHAT DO YOU WANT TO EAT" NOTE ═══════
// Separate from the AI's own picks — a free-text ask the person types once
// per week. Always shown to the cook automatically (see renderCook()); can
// also be placed directly into a real meal slot via the day/meal picker
// below, reusing the exact chip pattern from the copy-to-date feature.
function onWeekNoteInput(val){
  weekNote=val;
  savePlanState();
  renderCook();
}
function toggleWeekNoteAdd(){
  const row=document.getElementById("week-note-add-row");
  const text=(weekNote||"").trim();
  if(!text){ toast("Type what you want to eat first."); return; }
  if(row.style.display!=="none"){ row.style.display="none"; return; }
  const dates=getWeekDates();
  const meals=[["bfastName","Breakfast"],["lunch","Lunch"],["dinner","Dinner"]];
  let html=`<div style="font-size:11px;color:var(--ink-faint);margin-bottom:5px">Add "${text.replace(/</g,"&lt;")}" to:</div>`;
  meals.forEach(([field,label])=>{
    html+=`<div style="font-size:10px;font-weight:700;color:var(--ink-soft);margin:5px 0 2px">${label}</div><div>`;
    dates.forEach((dtEntry,idx)=>{
      const dayLocked=plan[idx]&&plan[idx].locked;
      html+=`<span onclick="${dayLocked?"":"placeWeekNoteDish("+idx+",'"+field+"')"}" style="display:inline-block;font-size:11px;font-weight:700;padding:4px 8px;margin:2px 3px 2px 0;border-radius:8px;cursor:${dayLocked?"default":"pointer"};background:${dayLocked?"#EEE":"var(--accent-light,#EEF3E2)"};color:${dayLocked?"#AAA":"var(--accent,#5C7A29)"}">${dtEntry.day}${dayLocked?" 🔒":""}</span>`;
    });
    html+=`</div>`;
  });
  row.innerHTML=html;
  row.style.display="block";
}
async function placeWeekNoteDish(dayIdx,field){
  const text=(weekNote||"").trim();
  if(!text||!plan[dayIdx]) return;
  if(plan[dayIdx].locked){ toast("That day is locked — unlock it first."); return; }
  const row=document.getElementById("week-note-add-row");
  toast("Finding a dish for that…");
  let dishName=text; // fallback if the API call fails
  try{
    const householdContext = await fetchHouseholdContext();
    const res=await fetch("/.netlify/functions/surprise",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({
        prompt:text,
        diet:profile.diet||"eggetarian",
        cuisine:(profile.cuisine&&profile.cuisine[0])||"south indian",
        mode:"craving",
        householdContext,
        avoid:profile.avoid||[]
      })
    });
    const data=await res.json();
    if(data && data.dish){ dishName=data.dish; }
  }catch(e){
    // network/API failure — fall back to placing the raw text rather than
    // silently doing nothing, but the toast below makes clear that's what happened.
  }
  // V01: AI results and typed text go through the same eligibility check as everything else.
  if(!isEligible(dishName)){
    toast(`"${dishName}" conflicts with your exclusions or diet, so it was not added. Change them in Settings first.`,4500);
    return;
  }
  if(field==="bfastName"){ plan[dayIdx].bfastName=dishName; plan[dayIdx].bfastProtein="custom"; }
  else if(field==="lunch"){ plan[dayIdx].lunch=dishName; }
  else if(field==="dinner"){ plan[dayIdx].dinner=dishName; plan[dayIdx].dinnerProtein="custom"; plan[dayIdx].dinnerProteinG=lunchAnchorG(dishName); }
  deriveDayNutrition(plan[dayIdx]);
  if(row) row.style.display="none";
  renderPlan();renderShopping();renderCook();savePlanState();
  const dt=getWeekDates()[dayIdx];
  if(dishName===text){
    toast(`Couldn't reach the dish generator — added "${text}" as typed to ${dt?dt.day:"that day"}`);
  }else{
    toast(`Added "${dishName}" to ${dt?dt.day:"that day"}`);
  }
}

// ═══════ COMMUNITY DISH EXCHANGE ═══════
// City-scoped, text-only, no accounts beyond what Vaara already has. See
// netlify/functions/community.js for why this is deliberately minimal.
let communityLoaded=false;
function toggleCommunityPanel(){
  const panel=document.getElementById("community-panel");
  const icon=document.getElementById("community-toggle-icon");
  const showing=panel.style.display!=="none";
  panel.style.display=showing?"none":"block";
  icon.textContent=showing?"Show":"Hide";
  if(!showing && !communityLoaded){ communityLoaded=true; loadCommunityDishes(); }
}
async function loadCommunityDishes(){
  const listEl=document.getElementById("community-list");
  const city=(profile&&profile.city)||"bangalore";
  try{
    const res=await fetch(`/.netlify/functions/community?city=${encodeURIComponent(city)}`);
    const data=await res.json();
    const posts=(data&&data.posts)||[];
    if(!posts.length){
      listEl.innerHTML=`<div style="padding:6px 0">Nobody's shared yet in your city — be the first.</div>`;
      return;
    }
    listEl.innerHTML=posts.map(p=>{
      const when=timeAgo(p.createdAt);
      const noteHtml=p.note?`<div style="color:var(--ink-faint);margin-top:2px">${escapeHtml(p.note)}</div>`:"";
      return `<div style="padding:8px 0;border-bottom:1px solid var(--border)">
        <div style="font-weight:700;color:var(--ink-soft)">${escapeHtml(p.dishName)}</div>
        ${noteHtml}
        <div style="color:var(--ink-faint);margin-top:3px;font-size:11px">${escapeHtml(p.authorName)} · ${when}</div>
      </div>`;
    }).join("");
  }catch(e){
    listEl.innerHTML=`<div style="padding:6px 0">Couldn't load right now — try again in a bit.</div>`;
  }
}
function timeAgo(ts){
  const mins=Math.floor((Date.now()-ts)/60000);
  if(mins<1) return "just now";
  if(mins<60) return `${mins}m ago`;
  const hrs=Math.floor(mins/60);
  if(hrs<24) return `${hrs}h ago`;
  return `${Math.floor(hrs/24)}d ago`;
}
function escapeHtml(s){
  return String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
async function submitCommunityDish(){
  const dishName=document.getElementById("community-dish-input").value.trim();
  const note=document.getElementById("community-note-input").value.trim();
  const authorName=document.getElementById("community-name-input").value.trim()||"A neighbour";
  if(!dishName){ toast("Add what you made first."); return; }
  const city=(profile&&profile.city)||"bangalore";
  try{
    const res=await fetch("/.netlify/functions/community",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({city,dishName,note,authorName})
    });
    if(!res.ok) throw new Error("failed");
    document.getElementById("community-dish-input").value="";
    document.getElementById("community-note-input").value="";
    toast("Shared! Thanks for adding to the pot.");
    loadCommunityDishes();
  }catch(e){
    toast("Couldn't share right now — try again in a bit.");
  }
}


// profile.companions = [{name, label, phone}]. Phone stored digits-only
// (country code included, no + or spaces) since that's what wa.me needs.
function toggleCompanionsPanel(){
  const panel=document.getElementById("companions-panel");
  const icon=document.getElementById("companions-toggle-icon");
  const showing=panel.style.display!=="none";
  panel.style.display=showing?"none":"block";
  icon.textContent=showing?"Show":"Hide";
  if(!showing) renderCompanions();
}
function renderCompanions(){
  const listEl=document.getElementById("companions-list");
  const companions=(profile&&profile.companions)||[];
  if(!companions.length){
    listEl.innerHTML=`<div style="font-size:12px;color:var(--ink-faint);padding:4px 0">Nobody saved yet — add your cook, a parent, or a friend below.</div>`;
    return;
  }
  listEl.innerHTML=companions.map((c,i)=>`
    <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
      <div>
        <div style="font-size:13px;font-weight:700;color:var(--ink-soft)">${escapeHtml(c.name)}</div>
        <div style="font-size:11px;color:var(--ink-faint)">${escapeHtml(c.label||"")}</div>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        <span onclick="messageCompanion(${i})" style="font-size:11px;font-weight:700;color:var(--accent,#5C7A29);cursor:pointer;padding:6px 10px;border:1px solid var(--accent,#5C7A29);border-radius:8px">Message to video call</span>
        <span onclick="removeCompanion(${i})" style="font-size:11px;color:var(--ink-faint);cursor:pointer;padding:0 4px">✕</span>
      </div>
    </div>`).join("");
}
function addCompanion(){
  const name=document.getElementById("companion-name-input").value.trim();
  const label=document.getElementById("companion-label-input").value.trim();
  const phoneRaw=document.getElementById("companion-phone-input").value.trim();
  const phone=phoneRaw.replace(/[^0-9]/g,"");
  if(!name||!phone){ toast("Add a name and WhatsApp number."); return; }
  if(phone.length<10){ toast("That number looks too short — include the country code."); return; }
  if(!profile.companions) profile.companions=[];
  profile.companions.push({name,label,phone});
  try{ localStorage.setItem("vaara_profile", JSON.stringify(profile)); }catch(e){}
  document.getElementById("companion-name-input").value="";
  document.getElementById("companion-label-input").value="";
  document.getElementById("companion-phone-input").value="";
  renderCompanions();
  toast(`${name} added`);
}
function removeCompanion(i){
  profile.companions.splice(i,1);
  try{ localStorage.setItem("vaara_profile", JSON.stringify(profile)); }catch(e){}
  renderCompanions();
}
function messageCompanion(i){
  const c=(profile.companions||[])[i];
  if(!c) return;
  // Honest about what this does: opens their WhatsApp chat, primed with a
  // message — WhatsApp itself has no public deep link to start the call
  // directly, so the recipient (or you) still taps the video icon there.
  const msg=`Hey! Cooking right now and could use a hand — free for a quick video call? 📹`;
  const url=`https://wa.me/${c.phone}?text=${encodeURIComponent(msg)}`;
  window.open(url,"_blank");
}

// ═══════ MUSIC / PODCAST SUGGESTION — a search shortcut, not a player ═══════
// Deliberately does not try to be a music player — no licensing, no
// embedding, no infrastructure. Just opens a Spotify search in the
// person's own account. Deliberately NOT tied to profile.cuisine — cuisine
// preference isn't the same thing as language spoken at home, and guessing
// wrong there is worse than staying generic. Kept generic on purpose.
function openMusicSuggestion(kind){
  const query=kind==="music" ? "cooking playlist" : "cooking podcast";
  window.open(`https://open.spotify.com/search/${encodeURIComponent(query)}`,"_blank");
}

