// Vaara — regen-nav.js
// Returns the set of dish names already used elsewhere in the current week's plan
// for a given meal field, so regenerating one day/meal doesn't just duplicate
// something sitting on another day.
function getUsedInWeek(field, excludeDayIndex){
  const used = new Set();
  plan.forEach((day,idx)=>{
    if(idx===excludeDayIndex || !day) return;
    if(day[field]) used.add(day[field]);
  });
  return used;
}

function regenMeal(di, field){
  if(plan[di].locked) return;
  let pool;
  if(field==="bfastName") pool = getBfastPool();
  else if(field==="lunch") pool = getLunchPool();
  else if(field==="dinner") pool = getDinnerPool();
  else return;
  const usedInWeek = getUsedInWeek(field, di);
  const available = pool.filter(p=>!usedInWeek.has(p.name));
  const finalPool0 = available.length>0 ? available : pool;
  // Refresh must change the dish. The day being refreshed is skipped by getUsedInWeek, so its own dish was
  // still in the pool and could come straight back. Only when it is the one dish left does it stay.
  const shownNow = plan[di][field];
  const notShown = finalPool0.filter(p=>p.name!==shownNow);
  const finalPool = notShown.length ? notShown : finalPool0;
  const chosen = pick(finalPool);
  if(!chosen){ toast("No dish fits your settings for that meal. Loosen an exclusion in Settings."); return; }
  plan[di][field] = chosen.name;
  if(field==="dinner"){ plan[di].dinnerProtein=chosen.protein; plan[di].dinnerProteinG=chosen.proteinG; plan[di].dinnerIsLeftover=false; }
  if(field==="bfastName"){ plan[di].bfastProtein=chosen.protein; }
  deriveDayNutrition(plan[di]);
  renderPlan();renderShopping();renderCook();savePlanState();
}

function regenDay(i){
  if(plan[i].locked)return;
  const usedB=getUsedInWeek("bfastName",i), usedLu=getUsedInWeek("lunch",i), usedD=getUsedInWeek("dinner",i);
  const bPoolFull=getBfastPool(),lPoolFull=getLunchPool(),dPoolFull=getDinnerPool();
  const bPoolAvail=bPoolFull.filter(p=>!usedB.has(p.name));
  const lPoolAvail=lPoolFull.filter(p=>!usedLu.has(p.name));
  const dPoolAvail=dPoolFull.filter(p=>!usedD.has(p.name));
  // Refreshing a day must change it: leave out what this day already shows, unless nothing else is left.
  const notNow = (pool, shown) => { const o = pool.filter(p=>p.name!==shown); return o.length ? o : pool; };
  const bPool=notNow(bPoolAvail.length>0?bPoolAvail:bPoolFull, plan[i].bfastName);
  const lPool=notNow(lPoolAvail.length>0?lPoolAvail:lPoolFull, plan[i].lunch);
  const dPool=notNow(dPoolAvail.length>0?dPoolAvail:dPoolFull, plan[i].dinner);
  const b=pickDish(bPool),d=pickDish(dPool);
  planBlockers=computePlanBlockers(bPoolFull,lPoolFull,dPoolFull);
  const month=startDate.getMonth();const fruits=FRUITS[month]||[];
  const day={locked:false};
  if(profile.meals.includes("breakfast")){day.bfastName=b.name;day.bfastProtein=b.protein;}
  const snack=makeSnack(fruits);
  if(profile.meals.includes("snack"))day.snack=snack;
  if(profile.meals.includes("dinner")){day.dinner=d.name;day.dinnerProtein=d.protein;day.dinnerProteinG=d.proteinG;}

  if(profile.meals.includes("lunch")){
    const bfastG = b.protein==="eggs" ? parseInt(profile.eggCount||3)*6 : (b.proteinG||PROTEIN_EST[b.protein]||6);
    const dinnerG = d.proteinG||0;
    let snackG=0;
    if(profile.meals.includes("snack")){
      const s=snack.toLowerCase();
      snackG = s.includes("peanut")||s.includes("nuts") ? 7 : s.includes("chana")||s.includes("chaat") ? 6 : s.includes("makhana") ? 5 : 4;
    }
    const dailyTarget=getEffectiveProteinTarget();
    const soFar = (profile.meals.includes("breakfast")?bfastG:0) + (profile.meals.includes("dinner")?dinnerG:0) + snackG;
    const gap = Math.max(dailyTarget - soFar, 0);

    const scored = lPool.map(item=>{
      const nm=item?.name||item;
      return {nm, g: estimateLunchProtein(nm), weight: item?.weight||1};
    });

    let chosen;
    if(gap >= 20){
      scored.sort((a,b2)=>b2.g-a.g);
      const topSlice = scored.slice(0, Math.max(1, Math.ceil(scored.length*0.4)));
      chosen = topSlice[Math.floor(Math.random()*topSlice.length)];
    } else if(gap >= 8){
      scored.sort((a,b2)=>b2.g-a.g);
      const topSlice = scored.slice(0, Math.max(1, Math.ceil(scored.length*0.65)));
      chosen = topSlice[Math.floor(Math.random()*topSlice.length)];
    } else {
      const weighted=[];
      scored.forEach(s=>{for(let w=0;w<s.weight;w++)weighted.push(s);});
      chosen = weighted[Math.floor(Math.random()*weighted.length)] || scored[0];
    }
    day.lunch = chosen?.nm || "";
  }

  plan[i]=day;
  deriveDayNutrition(day, plan);
  renderPlan();renderShopping();renderCook();savePlanState();
}
function toggleLock(i){plan[i].locked=!plan[i].locked;renderPlan();savePlanState();}
// ═══════ HOUSEHOLD MEMORY — signal recording ═══════
// Fire-and-forget: never blocks the UI, never surfaces an error to the
// user if it fails (this is a background enrichment signal, not a
// critical action -- losing one signal occasionally is a non-event; a
// failed dish edit or a stuck UI because of a tracking call would not
// be). Only fires for identified users (real email) -- a guest with no
// email has no stable identity to attach memory to, and building memory
// under a throwaway/anonymous key isn't worth the complexity for what
// it would return.
function recordHouseholdSignal(dish, signal){
  if(!profile || !profile.email || !dish) return;
  try {
    fetch("/.netlify/functions/household-memory", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ email: profile.email, dish: dish.trim(), signal })
    }).catch(()=>{});
  } catch(e) {}
}

function startEdit(di,field){editingCell={d:di,f:field};renderPlan();const ei=document.getElementById("ei");if(ei){ei.focus();ei.select();}}
function saveEdit(){
  if(!editingCell)return;
  const ei=document.getElementById("ei");
  const oldValue = plan[editingCell.d][editingCell.f];
  if(ei)plan[editingCell.d][editingCell.f]=ei.value;
  const newValue = plan[editingCell.d][editingCell.f];
  // V01: a hand-typed dish may not break the person's own exclusions or diet.
  if(oldValue!==newValue && newValue && !isEligible(newValue)){
    plan[editingCell.d][editingCell.f]=oldValue;
    toast(`"${newValue}" conflicts with your exclusions or diet, so it was not saved. Change them in Settings first.`,4500);
    editingCell=null;renderPlan();
    return;
  }
  // A real edit, not just re-saving the same text unchanged -- the old
  // suggestion was specifically rejected in favor of something else,
  // which is exactly the "avoid this" signal worth remembering.
  if(oldValue && newValue && oldValue.trim() !== newValue.trim()){
    recordHouseholdSignal(oldValue, "swapped");
  }
  {
    // A hand-typed dish no longer matches the protein code of the dish it replaced.
    const day=plan[editingCell.d];
    if(oldValue!==newValue){
      if(editingCell.f==="bfastName") day.bfastProtein="custom";
      else if(editingCell.f==="dinner"){ day.dinnerProtein="custom"; day.dinnerProteinG=lunchAnchorG(newValue); day.dinnerIsLeftover=false; }
    }
    deriveDayNutrition(day);
  }
  editingCell=null;renderPlan();renderShopping();renderCook();savePlanState();
}
function changeWeek(days){startDate=new Date(startDate);startDate.setDate(startDate.getDate()+days);plan=[];weekNote="";generatePlan();renderPlan();renderShopping();renderCook();}
function switchTab(name,_skipHistory){
  const order=["plan","camera","shopping","cook","tiffin","leftovers","occasions","subscribe"];
  document.querySelectorAll(".tab").forEach((t,i)=>{
    const isOn=order[i]===name;
    t.classList.toggle("on",isOn);
    if(isOn) t.scrollIntoView({behavior:"smooth",inline:"center",block:"nearest"});
  });
  document.querySelectorAll(".tc").forEach(t=>t.classList.remove("on"));
  document.getElementById("tc-"+name).classList.add("on");
  // Visible on-screen Back affordance — the phone's own back button/gesture
  // isn't reliable here: an installed iOS PWA has no back gesture at all,
  // and Android's hardware back had nothing in history to pop (see the
  // history.pushState pairing below), so it used to just exit the app
  // instead of returning to Plan. This button works identically everywhere.
  const backBtn=document.getElementById("app-back-btn");
  if(backBtn) backBtn.style.display = (name==="plan") ? "none" : "flex";
  // Give the main app real browser-history entries, the same way onboarding
  // already does, so the hardware/gesture back button on Android returns to
  // Plan instead of exiting the installed app. _skipHistory is set when we're
  // already responding to a popstate event, to avoid pushing a duplicate entry.
  if(!_skipHistory) history.pushState({appTab:name},"","");
  if(name==="subscribe"){ renderSubStatus(); renderTrialStatus(); renderSubscribePricing(); }
  if(name==="camera"){ renderSavedRecipes(); }
  if(name==="tiffin"){
    const tiffinAvoidEl = document.getElementById("tiffin-avoid");
    // Carry over allergies from the main profile automatically, so a parent
    // doesn't have to remember to re-type them in a second place. Only fills
    // it if empty, so it never overwrites something already typed here.
    if(tiffinAvoidEl && !tiffinAvoidEl.value && profile.avoid && profile.avoid.length){
      tiffinAvoidEl.value = profile.avoid.join(", ");
    }
    syncTiffinDietToProfile();
  }
}

function scrollTabs(){
  const el=document.getElementById("tabs-scroll");
  if(el) el.scrollBy({left:140,behavior:"smooth"});
}

// Hide the scroll arrow once the user has scrolled to the end of the tab bar
(function setupTabsScrollListener(){
  const el=document.getElementById("tabs-scroll");
  const btn=document.getElementById("tabs-scroll-btn");
  if(!el||!btn) return;
  function checkScrollEnd(){
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    btn.classList.toggle("hidden", atEnd);
  }
  el.addEventListener("scroll", checkScrollEnd);
  setTimeout(checkScrollEnd, 200);
})();

// ── Trial tracking (5 free days from first use, then soft paywall unless subscribed) ──
const TRIAL_DAYS = 5;

// ── Owner access is a client-side flag only (see isOwner() below). It does not
// protect real payment data; it only spares the owner their own paywall. The old
// URL-key unlock and its hardcoded key were removed (7 Oct 2026 audit, V10).
