// Vaara — plan.js

// Anchor only: the protein dish in a lunch/dinner line, by keyword.
function lunchAnchor(dishName){
  if(!dishName) return {g:4, key:"staple"};
  const l=dishName.toLowerCase();
  if(l.includes("chicken")) return {g:22,key:"chicken"};
  if(l.includes("mutton")||l.includes("keema")) return {g:20,key:"mutton"};
  if(l.includes("fish")) return {g:18,key:"fish"};
  if(l.includes("prawn")) return {g:18,key:"prawn"};
  if(l.includes("egg")) return {g:12,key:"eggs"};
  if(l.includes("paneer")) return {g:14,key:"paneer"};
  if(l.includes("soya")) return {g:14,key:"soya"};
  if(l.includes("rajma")) return {g:12,key:"rajma"};
  if(l.includes("channa")||l.includes("chana")||l.includes("chole")||l.includes("kadala")) return {g:12,key:"channa"};
  if(l.includes("moong")) return {g:10,key:"moong"};
  if(l.includes("kootu")||l.includes("avial")||l.includes("kurma")) return {g:9,key:"mixed veg"};
  if(l.includes("dal")||l.includes("sambar")||l.includes("rasam")||l.includes("kuzhambu")||l.includes("pulissery")||l.includes("morkuzhambu")||l.includes("mor curry")) return {g:8,key:"dal"};
  if(l.includes("biryani")||l.includes("pulao")) return {g:8,key:"staple"};
  if(l.includes("curd")||l.includes("raita")||l.includes("yoghurt")||l.includes("yogurt")) return {g:5,key:"curd"};
  return {g:4,key:"staple"}; // plain rice/sides with no clear protein anchor
}
function lunchAnchorG(dishName){ return lunchAnchor(dishName).g; }

// Whole plate for a lunch line (anchor + rotis/rice/curd on the side).
function estimateLunchProtein(dishName){
  const a = lunchAnchor(dishName);
  return a.g + plateExtrasG(dishName, a.key);
}

// Whole plate for any meal, given the anchor grams and what the anchor is.
function mealPlateG(text, anchorG, anchorKey){
  return (anchorG||0) + plateExtrasG(text, anchorKey);
}

// ═══════ ONE NUTRITION DERIVATION (V03, 7 Oct 2026 audit) ═══════
// Every change to a day (edit, copy, refresh, weekly-note placement, surprise
// add, import) goes through this, so the numbers on screen always come from
// the day's current meals: meal estimates, the top-ups needed to close the gap,
// the daily total, carbs and fibre. Top-ups are DERIVED, never carried over,
// because the old ones were sized for the old meals. Before this, saveEdit only
// refreshed dinners, copy dropped top-ups from the total, and imports showed 0g.
function deriveDayNutrition(day, siblings){
  if(!day) return 0;
  const mealsTotal=estimateProtein(day); // also refreshes bfastG/lunchG/dinnerG/snackG
  estimateDayCarbFibre(day);
  const ctx=proteinAddOnContext(siblings||(typeof plan!=="undefined"?plan:[]), day);
  day.proteinAddOns=null;
  let total=mealsTotal;
  const gap=getEffectiveProteinTarget()-mealsTotal;
  if(gap>5){
    const addons=getProteinAddOn(profile.diet||"eggetarian",gap,ctx);
    if(addons&&addons.length){
      day.proteinAddOns=addons;
      total+=addons.reduce((sum,a)=>sum+a.g,0);
    }
  }
  day.totalProtein=total;
  return total;
}

function estimateProtein(day){
  // Each meal is calculated separately (bfastG/lunchG/dinnerG/snackG), stored
  // on the day object, and then totalled — previously this math happened but
  // was thrown away, leaving only one blended number with no way to see which
  // meal was actually carrying the protein. renderPlan() now shows the
  // per-meal breakdown using these same fields.
  let bfastG=0,lunchG=0,dinnerG=0,snackG=0;
  if(day.bfastProtein){
    const custom = day.bfastProtein==="custom";
    const anchor = day.bfastProtein==="eggs" ? parseInt(profile.eggCount||3)*6
      : (!custom && day.bfastProteinG) ? day.bfastProteinG : (PROTEIN_EST[day.bfastProtein]||6);
    bfastG = mealPlateG(day.bfastName, anchor, day.bfastProtein);
  }
  if(day.lunch) lunchG=estimateLunchProtein(day.lunch);
  if(day.dinner && day.dinner!=="Out / Flexible"){
    let anchor=0, key=day.dinnerProtein;
    if(day.dinnerProteinG) anchor=day.dinnerProteinG;
    else if(day.dinnerProtein) anchor=(PROTEIN_EST[day.dinnerProtein]||8);
    if(day.dinnerProtein==="custom"||day.dinnerIsLeftover) key=lunchAnchor(day.dinner).key;
    if(anchor) dinnerG = mealPlateG(day.dinner, anchor, key);
  }
  if(day.snack){
    const s=day.snack.toLowerCase();
    if(s.includes("peanut")||s.includes("nuts")) snackG=7;
    else if(s.includes("chana")||s.includes("chaat")) snackG=6;
    else if(s.includes("makhana")) snackG=5;
    else snackG=3;
  }
  day.bfastG=bfastG; day.lunchG=lunchG; day.dinnerG=dinnerG; day.snackG=snackG;
  return bfastG+lunchG+dinnerG+snackG;
}

// ── Cross-week dish memory: without this, usedB/usedL/usedD reset to empty
// every time a new week is generated, so dishes can repeat as early as week 2
// even with a large combined pool. This remembers the last 3 weeks per meal
// type and avoids re-serving those dishes, as long as the pool is big enough
// to still fill a full week without starving smaller pools (e.g. Continental,
// Jain dinner) into forced repeats.
function getDishHistoryStore(mealType){
  try { return JSON.parse(localStorage.getItem("vaara_history_"+mealType) || "{}"); }
  catch(e){ return {}; }
}
function saveDishHistory(mealType, weekKey, dishNames){
  try {
    const store = getDishHistoryStore(mealType);
    store[weekKey] = dishNames;
    const keys = Object.keys(store).sort();
    while(keys.length > 3){ delete store[keys.shift()]; }
    localStorage.setItem("vaara_history_"+mealType, JSON.stringify(store));
  } catch(e) {}
}
function getRecentDishNames(mealType, currentWeekKey){
  const store = getDishHistoryStore(mealType);
  const names = new Set();
  Object.keys(store).forEach(k=>{
    if(k===currentWeekKey) return;
    (store[k]||[]).forEach(n=>names.add(n));
  });
  return names;
}
// "Changed from last week" indicator: compares against the single most recent
// PRIOR week specifically (not the pooled last-3-weeks set getRecentDishNames
// uses for anti-repeat), so the dot means exactly "different from last time",
// not just "not seen recently". Returns null when there's no prior week to
// compare against yet (first week using the app) so callers can skip the dot
// rather than show a false "changed" signal.
function isChangedFromLastWeek(field, dishName, currentWeekKey){
  const mealType = field==="bfastName"?"bfast":field==="lunch"?"lunch":field==="dinner"?"dinner":null;
  if(!mealType || !dishName) return null;
  const store = getDishHistoryStore(mealType);
  const priorKeys = Object.keys(store).filter(k=>k<currentWeekKey).sort();
  if(!priorKeys.length) return null;
  const lastWeekKey = priorKeys[priorKeys.length-1];
  const lastWeekDishes = store[lastWeekKey]||[];
  return !lastWeekDishes.includes(dishName);
}

// ═══════ CHUTNEY ROTATION ═══════
// Dishes across the pools use a generic "+ Chutney" suffix (Idli + Chutney,
// Dosa + Chutney, etc.) rather than naming a specific chutney — meaning every
// idli/dosa day looked identical in the plan even though real households vary
// which chutney they make. This resolves the generic suffix into an actual
// named chutney at plan-generation time, with diet safety and short-term
// no-repeat memory, same pattern as Surprise Me's anti-repeat (vaara_surprise_recent_*).
// Dishes that already name a SPECIFIC chutney (+ Coconut Chutney, + Allam
// Chutney, etc.) are left untouched — only the bare generic "+ Chutney" gets resolved.
const CHUTNEY_POOL = [
  {name:"Coconut Chutney", diet:"vegan"},
  {name:"Coriander-Coconut Chutney", diet:"vegan"},
  {name:"Onion-Tomato Chutney", diet:"vegan"},
  {name:"Green Chutney", diet:"vegan"},
  {name:"Sweet Tamarind Chutney", diet:"vegan"},
  {name:"Tomato Thokku", diet:"vegan"},
  {name:"Peanut Chutney", diet:"vegan"},
  {name:"Moringa Leaves Chutney", diet:"vegan"},
  {name:"Raw Green Tomato Chutney", diet:"vegan"},
  {name:"Chana Dal Chutney", diet:"vegan"},
  {name:"Raw Mango Chutney", diet:"vegan"},
  {name:"Ridge Gourd Chutney", diet:"vegan"},
  {name:"Methi Chutney", diet:"vegan"},
  {name:"Capsicum Peanut Chutney", diet:"vegan"},
  {name:"Red Bell Pepper Chutney", diet:"vegan"},
  {name:"Zucchini Chutney", diet:"vegan"},
  {name:"Walnut Chutney", diet:"vegan"},
  {name:"Mint Peanut Chutney", diet:"vegan"},
  {name:"Red Coconut Chutney", diet:"vegan"},
  {name:"Chilli Garlic Chutney", diet:"vegan"},
  {name:"Mango Coconut Chutney", diet:"vegan"},
  {name:"Mint Yogurt Chutney", diet:"vegetarian"}, // dairy — excluded for vegan below
  {name:"Amla Chutney", diet:"vegan"}, // Indian gooseberry, a tangy seasonal favourite
];

function getChutneyPoolForDiet(diet){
  const d = diet || profile.diet || "eggetarian";
  const base = d === "vegan" ? CHUTNEY_POOL.filter(c => c.diet === "vegan") : CHUTNEY_POOL;
  // V01: every chutney must pass the same eligibility check as a main dish
  // (avoid list incl. hidden ingredients, plus diet: no onion/garlic chutneys
  // for Jain, no dairy for vegan). Nothing is added back if this empties it.
  return base.filter(c => isEligible(c.name));
}
function getRecentChutneys(){
  try {
    const raw = localStorage.getItem("vaara_chutney_recent");
    return new Set(raw ? JSON.parse(raw) : []);
  } catch(e){ return new Set(); }
}
function saveChutneyShown(name){
  try {
    const recent = Array.from(getRecentChutneys());
    recent.push(name);
    // Keep the last 5 — pool has 20+ vegan options, so this comfortably
    // avoids repeats within a single week's plan without exhausting a smaller
    // vegan-only pool on a long-running household.
    while(recent.length > 5) recent.shift();
    localStorage.setItem("vaara_chutney_recent", JSON.stringify(recent));
  } catch(e){}
}
// Only resolves a bare, generic "+ Chutney" ending — dishes that already name
// a specific chutney (+ Coconut Chutney, + Allam Chutney) pass through unchanged.
function resolveChutney(dishName, diet){
  if(!dishName || !/\+ Chutney$/.test(dishName.trim())) return dishName;
  const pool = getChutneyPoolForDiet(diet);
  // No chutney fits: serve the dish without one rather than add one that breaks a rule.
  if(!pool.length) return dishName.trim().replace(/\s*\+ Chutney$/, "");
  const recent = getRecentChutneys();
  const available = pool.filter(c => !recent.has(c.name));
  const choices = available.length ? available : pool;
  const chosen = choices[Math.floor(Math.random() * choices.length)];
  saveChutneyShown(chosen.name);
  return dishName.replace(/\+ Chutney$/, "+ " + chosen.name);
}

function generatePlan(){

  const month=startDate.getMonth();
  const fruits=FRUITS[month]||FRUITS[0];
  const bPool=getBfastPool(),lPool=getLunchPool(),dPool=getDinnerPool();
  const weekKey = startDate.toISOString().slice(0,10);
  const recentB = getRecentDishNames("bfast", weekKey);
  const recentL = getRecentDishNames("lunch", weekKey);
  const recentD = getRecentDishNames("dinner", weekKey);
  const seedIfSafe = (pool, recent) => {
    const validRecent = [...recent].filter(n=>pool.some(x=>x.name===n));
    return (pool.length - validRecent.length) >= 7 ? new Set(validRecent) : new Set();
  };
  const usedB=seedIfSafe(bPool, recentB),usedL=seedIfSafe(lPool, recentL),usedD=seedIfSafe(dPool, recentD);
  const dailyTarget=getEffectiveProteinTarget();
  const pressure=proteinPressure();
  planBlockers=computePlanBlockers(bPool,lPool,dPool);

  // Batter-day clustering: if the user preps idli/dosa batter in bulk, cluster
  // 2-3 consecutive days around the same batch instead of picking breakfast
  // fresh and independently each day — one batch realistically covers several
  // meals, varying the form (idli one day, dosa the next) rather than the exact
  // same dish repeating.
  let batterWindow = null, batterFamily = [];
  if(profile.batterPrep==="yes"){
    batterFamily = bPool.filter(x=>{
      const n = x.name.toLowerCase();
      return n.includes("idli") || n.includes("uttapam") || n.includes("set dosa") || (n.includes("dosa") && !n.includes("rava"));
    });
    if(batterFamily.length>=2){
      const windowStart = Math.floor(Math.random()*5);
      const windowLen = Math.min(3, batterFamily.length, 7-windowStart);
      batterWindow = {start:windowStart, end:windowStart+windowLen-1};
    }
  }

  const np=[];
  for(let i=0;i<7;i++){
    if(plan[i]?.locked){np.push(plan[i]);continue;}
    // The seventh day is normally an 'Out / Flexible' dinner. Fixed daily rules
    // (e.g. chapati and eggs every day) mean no eat-out day, so keep it planned.
    const dr=profile.dailyRules||{};
    const hasDinnerRule=!!(dr.eggProtein||dr.curry||dr.chapati);
    const isOut=i===6&&!hasDinnerRule;
    const day={locked:false};

    // Breakfast — protein-aware when the target needs it
    let b;
    if(batterWindow && i>=batterWindow.start && i<=batterWindow.end){
      const unusedBatter = batterFamily.filter(x=>!usedB.has(x.name));
      const familyPool = unusedBatter.length>0?unusedBatter:batterFamily;
      b = familyPool[Math.floor(Math.random()*familyPool.length)];
    } else {
      b=pickProteinAware(bPool, usedB, x=>mealPlateG(x.name, breakfastAnchorG(x), x.protein), pressure);
    }
    usedB.add(b.name);
    if(profile.meals.includes("breakfast")){day.bfastName=b.name;day.bfastProtein=b.protein;day.bfastProteinG=b.proteinG||0;}
    const bfastG = mealPlateG(b.name, breakfastAnchorG(b), b.protein);

    // Dinner — carries the heaviest protein weight typically; protein-aware too
    const d=pickProteinAware(dPool, usedD, x=>mealPlateG(x.name, dinnerAnchorG(x), x.protein), pressure);
    usedD.add(d.name);
    if(profile.meals.includes("dinner")){
      day.dinner=isOut?"Out / Flexible":d.name;
      day.dinnerProtein=isOut?"":d.protein;
      day.dinnerProteinG=isOut?0:(d.proteinG||0);
    }
    const dinnerG = isOut?0:mealPlateG(d.name, dinnerAnchorG(d), d.protein);

    // Snack — small fixed contribution
    const snack=makeSnack(fruits);
    if(profile.meals.includes("snack"))day.snack=snack;
    let snackG=4;
    if(profile.meals.includes("snack")){
      const s=snack.toLowerCase();
      if(s.includes("peanut")||s.includes("nuts")) snackG=7;
      else if(s.includes("chana")||s.includes("chaat")) snackG=6;
      else if(s.includes("makhana")) snackG=5;
    } else snackG=0;

    // Lunch — this is where we close the gap toward the daily target.
    // Score every available lunch option, then bias toward higher-protein
    // dishes proportional to how far behind target we already are.
    if(profile.meals.includes("lunch")){
      const soFar = (profile.meals.includes("breakfast")?bfastG:0)
                  + (profile.meals.includes("dinner")?dinnerG:0)
                  + snackG;
      const gap = Math.max(dailyTarget - soFar, 0);

      const available=lPool.filter(item=>{
        const nm=item?.name||item;
        return !usedL.has(nm);
      });
      const candidates = available.length ? available : lPool;
      const scored = candidates.map(item=>{
        const nm=item?.name||item;
        return {item, nm, g: estimateLunchProtein(nm), weight: item?.weight||1};
      });

      let chosen;
      if(gap >= 20){
        // Well short of target — strongly favour the highest protein options
        scored.sort((a,b)=>b.g-a.g);
        const topSlice = scored.slice(0, Math.max(1, Math.ceil(scored.length*0.4)));
        chosen = topSlice[Math.floor(Math.random()*topSlice.length)];
      } else if(gap >= 8){
        // Moderately short — mild bias toward higher protein, still varied
        scored.sort((a,b)=>b.g-a.g);
        const topSlice = scored.slice(0, Math.max(1, Math.ceil(scored.length*0.65)));
        chosen = topSlice[Math.floor(Math.random()*topSlice.length)];
      } else {
        // Close to or past target already — pick freely using normal weighting
        const weighted=[];
        scored.forEach(s=>{for(let w=0;w<s.weight;w++)weighted.push(s);});
        chosen = weighted[Math.floor(Math.random()*weighted.length)] || scored[0];
      }

      const lName = chosen?.nm || "";
      usedL.add(lName);
      day.lunch = lName;

      // Leftover-aware dinner: if the user opted in, and lunch's main dish is a
      // genuine leftover candidate (not a one-pot rice dish with nothing to repurpose),
      // swap the already-picked dinner for a "reuse lunch's main" version instead.
      if(profile.leftoverAware==="on" && profile.meals.includes("dinner") && !isOut){
        const entree = lName.split("+")[0].trim();
        const entreeLower = entree.toLowerCase();
        const onePotTerms = ["biryani","pulao","khichdi","curd rice","rice"];
        const isGoodLeftover = entree.length>0 && !onePotTerms.some(t=>entreeLower.includes(t));
        if(isGoodLeftover){
          const sides=["Papad","Curd","Pickle","Salad","Raita"];
          const side=sides[Math.floor(Math.random()*sides.length)];
          day.dinner = `${entree} (leftover) + 2 Roti + ${side}`;
          day.dinnerProtein = d.protein;
          day.dinnerProteinG = lunchAnchorG(lName);
          day.dinnerIsLeftover = true;
        }
      }
    }

    // Resolve any generic "+ Chutney" endings into a specific, rotated chutney
    // (diet-safe, no-repeat) before this day is locked into the plan.
    if(day.bfastName) day.bfastName = resolveChutney(day.bfastName, profile.diet);
    if(day.lunch) day.lunch = resolveChutney(day.lunch, profile.diet);
    if(day.dinner) day.dinner = resolveChutney(day.dinner, profile.diet);

    // Whole-plate nutrition + food top-ups, aware of what this week already has
    // (after chutney resolution, so a peanut chutney is counted).
    np.push(day);
    deriveDayNutrition(day, np);
  }
  plan=np;
  saveDishHistory("bfast", weekKey, np.map(d=>d.bfastName).filter(Boolean));
  saveDishHistory("lunch", weekKey, np.map(d=>d.lunch).filter(Boolean));
  saveDishHistory("dinner", weekKey, np.map(d=>d.dinner).filter(n=>n&&n!=="Out / Flexible"));
  savePlanState();
  let ref=null; try{ ref=localStorage.getItem("vaara_ref"); }catch(e){}
  trackEvent("plan_generated", ref ? { days: np.length, ref } : { days: np.length }); // was never tracked before -- the actual core action of the app had zero usage data

}

// ═══════ SEASONAL BACKGROUND ═══════
// Tints the page background by season, using calendar month — real data
// already computed for the seasonal-vegetables feature, not a new detection.
// Colors are light tints from the same hue family as the existing season
// pill (amber/blue/purple) so the two stay visually consistent.
const SEASON_BG = {
  SUMMER: "#F8ECC7",
  MONSOON: "#DCE7F7",
  WINTER: "#F0E3EA",
};
function applySeasonalBackground(seasonLabel){
  const color = SEASON_BG[seasonLabel] || getComputedStyle(document.documentElement).getPropertyValue("--cream").trim();
  document.documentElement.style.setProperty("--season-bg", color);
}

// Monsoon is when people fall ill more often -- this surfaces a real,
// concrete immunity tip only during that season, tied to dishes that
// actually exist in the pool (not generic "eat healthy" advice). Rotates
// weekly using the week's own date as a seed, so it's stable within a week
// but varies week to week, same pattern as the chutney rotation.
const IMMUNITY_TIPS = [
  "Monsoon tip: try Ginger Tulsi Kadha alongside dinner tonight, a traditional warm drink. It's in your dish pool now.",
  "Monsoon tip: Turmeric Milk (Haldi Doodh) before bed is a classic Indian home drink, now in your dinner options.",
  "Monsoon tip: Amla Chutney is a tangy seasonal favourite, now in the chutney rotation, so it'll show up on its own.",
  "Monsoon tip: Ginger Garlic Pepper Rasam is a warming, peppery rasam, worth adding to this week's plan.",
];
// Same tips, same window (June–Sept), but without calling it "monsoon" --
// that's an Indian seasonal term tied to actual weather that doesn't apply
// everywhere (Boston, for instance, has no monsoon). The dishes are still
// genuinely useful in cold-and-flu season regardless of location, just
// framed honestly instead of borrowing a season that isn't real there.
const IMMUNITY_TIPS_NEUTRAL = [
  "Seasonal tip: try Ginger Tulsi Kadha alongside dinner tonight, a traditional warm drink. It's in your dish pool now.",
  "Seasonal tip: Turmeric Milk (Haldi Doodh) before bed is a classic Indian home drink, now in your dinner options.",
  "Seasonal tip: Amla Chutney is a tangy seasonal favourite, now in the chutney rotation, so it'll show up on its own.",
  "Seasonal tip: Ginger Garlic Pepper Rasam is a warming, peppery rasam, worth adding to this week's plan.",
];
function updateImmunityTip(seasonLabel){
  const el = document.getElementById("immunity-tip");
  if(!el) return;
  if(seasonLabel !== "MONSOON"){ el.style.display = "none"; return; }
  const isInternational = profile.city==="outside-india" || profile.city==="us";
  const tips = isInternational ? IMMUNITY_TIPS_NEUTRAL : IMMUNITY_TIPS;
  const weekKey = startDate.toISOString().slice(0,10);
  const idx = Math.abs(weekKey.split("").reduce((a,c)=>a+c.charCodeAt(0),0)) % tips.length;
  el.textContent = tips[idx];
  el.style.display = "block";
}

function toggleInspirationForm(){
  const f = document.getElementById("insp-form");
  if(f) f.style.display = f.style.display==="none" ? "block" : "none";
}
function updateInspirationCount(){
  const el = document.getElementById("insp-count");
  if(!el) return;
  const n = getSavedRecipes().length;
  el.textContent = n>0 ? `${n} saved` : "";
}

// Lets someone type ANY dish name and get real ingredients/steps back --
// unlike getDishTooltip(), which only shows a one-line description for
// dishes already in the app's built-in dictionary and only for dishes
// already sitting in a plan. This works for anything, typed fresh.
async function lookupRecipe(){
  const nameEl = document.getElementById("recipe-lookup-name");
  const dishName = nameEl.value.trim();
  if(!dishName){ toast("Type a dish name first."); return; }

  const status = document.getElementById("recipe-lookup-status");
  const resultBox = document.getElementById("recipe-lookup-result");
  status.style.display = "block";
  status.textContent = "Looking that up...";
  resultBox.style.display = "none";

  // Real bug found 2026-09-29 (live audit): no client-side timeout meant
  // the UI just sat on "Looking that up..." for however long it took the
  // browser to give up on its own (reported: 35-40s) before showing a
  // generic error. 25s here covers the server's two attempts (13s + 8s, see
  // recipe.js) with a little headroom, so the person gets a clear,
  // reasonably-fast answer either way instead of an open-ended spinner.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);

  try {
    const response = await fetch("/.netlify/functions/recipe", {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dishName, diet: profile.diet || "eggetarian" })
    });
    clearTimeout(timeoutId);
    const data = await response.json();

    if(data.error){
      status.textContent = data.error === "not_a_real_dish"
        ? (data.detail || "That doesn't look like a real dish — try a different name.")
        : data.error === "timeout"
        ? "That's taking too long. Try again, or try a simpler dish name."
        : "Couldn't fetch that recipe right now. Try again in a bit.";
      // This error type was previously indistinguishable from the UI alone
      // (api_call_failed and parse_failed showed the identical generic
      // message) -- now visible in the stats page to actually diagnose it.
      trackEvent("recipe_lookup_failed", { errorType: data.error, dishName, detail: data.detail, raw: data.raw });
      return;
    }

    resultBox.innerHTML = `
      <div style="font-family:var(--font-dish);font-size:20px;font-weight:700;margin-bottom:4px">${data.dish}</div>
      <div style="font-size:11px;color:var(--ink-faint);margin-bottom:12px">${data.serves ? "Serves " + data.serves : ""}${data.serves && data.time ? " · " : ""}${data.time ? data.time + " mins" : ""}</div>
      <div style="font-size:11px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">Ingredients</div>
      <ul style="margin:0 0 12px 18px;padding:0;font-size:13px;color:var(--ink-soft);line-height:1.7">
        ${data.ingredients.map(i => `<li>${i}</li>`).join("")}
      </ul>
      <div style="font-size:11px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">Steps</div>
      <ol style="margin:0 0 0 18px;padding:0;font-size:13px;color:var(--ink-soft);line-height:1.7">
        ${data.steps.map(s => `<li>${s}</li>`).join("")}
      </ol>
    `;
    resultBox.style.display = "block";
    status.style.display = "none";
  } catch(err){
    clearTimeout(timeoutId);
    status.textContent = err.name === "AbortError"
      ? "That's taking too long. Try again, or try a simpler dish name."
      : "Something went wrong. Try again.";
    trackEvent("recipe_lookup_failed", { errorType: err.name === "AbortError" ? "client_timeout" : "client_exception", dishName });
  }
}
// Shares the exact same storage as addSavedRecipe() in the Camera tab — this
// is a second, always-visible entry point into the same list, not a
// duplicate feature. No note field here, kept deliberately quick since the
// whole point is "see it, save it in two seconds" while looking at the plan.
function addInspirationFromPlan(){
  const nameEl = document.getElementById("insp-name");
  const urlEl = document.getElementById("insp-url");
  const name = nameEl.value.trim();
  let url = urlEl.value.trim();
  if(!name){ toast("Give the dish a name first."); return; }
  if(url && !/^https?:\/\//i.test(url)) url = "https://" + url;
  const list = getSavedRecipes();
  list.unshift({ id: Date.now(), name, url, note: "", savedAt: new Date().toISOString() });
  setSavedRecipes(list);
  nameEl.value = ""; urlEl.value = "";
  toggleInspirationForm();
  toast(url ? "Saved! Find it in the Camera tab anytime." : "Saved as a note — find it in the Camera tab anytime.");
  updateInspirationCount();
}

