// Vaara — diet.js
function getBfastPool(){
  const diet=profile.diet||"eggetarian";
  // FIX: previously custom dishes only got a small weight boost inside the
  // full general pool (50-90+ entries), so they were still a minority and
  // the plan wandered regardless of what someone explicitly typed in. When
  // this toggle is on, the pool becomes ONLY the custom dishes -- still
  // diet-filtered for safety, but nothing from the general pool mixed in.
  if(profile.onlyCustomDishes && profile.customBfast && profile.customBfast.length){
    let customPool = profile.customBfast.map(n=>({name:completeMeal(n.trim(),"breakfast"),protein:"custom",proteinG:8,weight:1}));
    customPool = dietFilter(customPool, diet).filter(d=>isEligible(d.name,d.protein));
    if(customPool.length) return customPool;
    // If diet-filtering removes everything (e.g. every custom dish conflicts
    // with the diet), fall through to the normal pool rather than return nothing.
  }
  // Solo/quick mode replaces the regional cuisine pool entirely with a small,
  // genuinely low-effort curated set -- explicit custom dishes above still win
  // if both are set, since typing your own dishes is a more specific signal
  // than a general "keep it simple" toggle.
  if(profile.soloQuickMode==="yes"){
    let quickPool=(SOLO_QUICK_BFAST[diet]||SOLO_QUICK_BFAST.eggetarian).map(s=>{const[n,p,g]=s.split("|");return{name:n,protein:p,proteinG:parseInt(g)||6,weight:1};});
    quickPool=dietFilter(quickPool,diet).filter(d=>isEligible(d.name,d.protein));
    quickPool=filterUSUnavailable(quickPool);
    if(quickPool.length) return quickPool;
  }
  const cuisines=profile.cuisine&&profile.cuisine.length?profile.cuisine:["tamil"];
  let pool=[];
  cuisines.forEach(c=>{
    const regional=(REGIONAL_BFAST[c]||[]);
    regional.forEach(s=>{
      const[n,p,g]=s.split("|");
      if(!pool.find(x=>x.name===n)) pool.push({name:n,protein:p||"mixed",proteinG:parseInt(g)||8,weight:1});
    });
  });
  // If no regional match, fall back to the old generic diet-only pool
  if(!pool.length){
    pool=(BFAST_BASE[diet]||BFAST_BASE.eggetarian).map(s=>{const[n,p,g]=s.split("|");return{name:n,protein:p,proteinG:parseInt(g)||8,weight:1};});
  }
  // DIET SAFETY: regional pools (e.g. Continental, Goan) contain hardcoded egg/meat
  // dishes with no built-in diet gating. Strip anything diet-incompatible here,
  // same rule already applied downstream for lunch and dinner pools.
  if(diet==="vegetarian"||diet==="vegan"||diet==="jain"){
    pool=pool.filter(d=>d.protein!=="eggs"&&!d.name.toLowerCase().includes("egg")&&!d.name.toLowerCase().includes("sausage")&&!d.name.toLowerCase().includes("pork")&&!d.name.toLowerCase().includes("bacon")&&!d.name.toLowerCase().includes("chicken")&&!d.name.toLowerCase().includes("fish")&&!d.name.toLowerCase().includes("omelette")&&!d.name.toLowerCase().includes("shakshuka"));
  }
  if(diet==="eggetarian"){
    pool=pool.filter(d=>!d.name.toLowerCase().includes("sausage")&&!d.name.toLowerCase().includes("pork")&&!d.name.toLowerCase().includes("bacon")&&!d.name.toLowerCase().includes("chicken")&&!d.name.toLowerCase().includes("fish"));
  }
  if(diet==="vegan"){
    pool=pool.filter(d=>!d.name.toLowerCase().includes("curd")&&!d.name.toLowerCase().includes("paneer")&&!d.name.toLowerCase().includes("ghee"));
  }
  pool = filterUSUnavailable(pool);
  // Only add egg dishes for egg-eating diets — boosted to weight:3 to match custom dishes
  // so they reliably surface even when the user has many non-egg custom dishes saved
  if(diet==="eggetarian"||diet==="non-veg"){
    const eggDishes=[
      {name:eggDish(profile.eggStyle,profile.eggCount,"breakfast"),protein:"eggs",proteinG:parseInt(profile.eggCount||3)*6,weight:3},
      {name:eggDish(profile.eggStyle,profile.eggCount,"breakfast").replace("Toast","Chapati"),protein:"eggs",proteinG:parseInt(profile.eggCount||3)*6,weight:3},
    ];
    eggDishes.forEach(e=>{
      const existing=pool.find(p=>p.name===e.name);
      if(existing) existing.weight=Math.max(existing.weight,3);
      else pool.push(e);
    });
  }
  // Boost base egg dishes to weight:3 for eggetarian so they compete fairly with custom dishes
  if(diet==="eggetarian"||diet==="non-veg"){
    pool.forEach(d=>{
      if(d.protein==="eggs") d.weight=Math.max(d.weight,3);
    });
  }
  // Custom dishes get higher weight so they appear more often, but base pool stays intact
  profile.customBfast.forEach(n=>{
    const existing=pool.find(p=>p.name.toLowerCase()===n.toLowerCase());
    if(existing) existing.weight=3;
    else pool.push({name:n,protein:"custom",proteinG:8,weight:3});
  });
  // Apply master diet filter
  pool = dietFilter(pool, diet);
  // Apply health filter
  pool = applyHealthFilter(pool, profile.healthConditions||[]);
  return pool.filter(d=>isEligible(d.name,d.protein));
}

// ═══════ MASTER DIET FILTER ═══════
// Shared avoid/allergy matching — plain substring matching alone silently misses
// cases like avoid term "nuts" (plural) against a dish containing "Nut Butter"
// (singular), even though it clearly should match. This checks both forms.
// Used everywhere a user's avoid-list is checked against a dish or snack name,
// since for allergies specifically, a missed match isn't just a wrong suggestion.
// Common-name variant groups: matching ANY member blocks food containing ANY
// member. Without this, saving "peanuts" missed "groundnut"/"moongphali"
// (same allergen, different common name), and saving "paneer" missed "cottage
// cheese" (same ingredient). Added per 5 Oct 2026 fix list item 1.
const AVOID_VARIANT_GROUPS = [
  ["peanut","peanuts","groundnut","groundnuts","moongphali"],
  ["paneer","cottage cheese"],
  ["almond","almonds"],
  ["cashew","cashews","kaju"],
  ["soy","soya","soybean","soyabean"],
  ["curd","yoghurt","yogurt","dahi"],
  ["chickpea","chickpeas","chana","channa","chole","kabuli chana","garbanzo"],
];
function matchesAvoidTerm(text, avoidTerm){
  const t = (text||"").toLowerCase();
  const a = (avoidTerm||"").toLowerCase().trim();
  if(!a) return false;
  // Expand to every known common-name variant of this avoid term so, e.g.,
  // "peanuts" also catches "groundnut"/"moongphali" and "paneer" also
  // catches "cottage cheese" -- same real-world food, different name.
  const group = AVOID_VARIANT_GROUPS.find(g=>g.includes(a)) || [a];
  return group.some(term=>{
    if(t.includes(term)) return true;
    // Check the other pluralization: "nuts" -> also try "nut", "egg" -> also try "eggs"
    const alt = term.endsWith("s") ? term.slice(0,-1) : term+"s";
    return t.includes(alt);
  });
}
// Single shared check: is this food item OK to show this profile at all?
// `extraText` is an optional second string (e.g. a protein/ingredient tag)
// checked alongside the item's own display name/text, since allergens can
// hide in a tag ("paneer/eggs") that never appears in the visible name.
// This is the one function every food-picking spot should call instead of
// re-deriving avoid logic locally -- main meals, snacks, protein top-ups,
// Leftovers, Kids Lunch, shopping list, free-text parsing.
function isAllowed(itemText, extraText){
  const avoidList = (profile && profile.avoid) || [];
  if(!avoidList.length) return true;
  const base = [itemText, extraText].filter(Boolean).join(" ");
  // The name alone is not enough: Chitranna never says "peanuts" but contains
  // them. Hidden ingredients are appended before matching (V01).
  const hay = stripNegations(base) + " " + hiddenIngredientsOf(base);
  return !avoidList.some(a=>matchesAvoidTerm(hay, a));
}

// ═══════ ONE ELIGIBILITY CHECK (V01, 7 Oct 2026 audit) ═══════
// Avoid list (name + tag + hidden ingredients) AND diet, in one call. Every
// place that puts food in front of someone, whether generated, custom, solo,
// chutney, snack, top-up, shopping default or import, asks this instead of
// re-deriving its own rule. It cannot know every recipe, so the hidden-
// ingredient table below is a partial list of COMMON hidden ingredients: an
// unknown dish is judged on its name only. Do not market this as allergy-safe.
const HIDDEN_INGREDIENTS = [
  [/chitranna|lemon rice|puliyogare|pulihora|tamarind rice|bisibele|vangi ?bath|poha|upma|sundal|mixture|chivda|chikki/, "peanuts groundnut nuts"],
  [/payasam|kheer|halwa|kesari|korma|kurma|makhani|butter masala|shahi|pongal/, "cashew nuts"],
  [/sambar|rasam|idli|dosa|dosai|uttapam|vada|vadai|pongal|khichdi|bisibele|kootu|paniyaram|adai|dhokla|\bdal\b|dhal|paruppu|\bdalia\b/, "dal lentil"],
  [/dhokla|khaman|handvo|khandvi|besan|chilla|cheela|pakoda|pakora|bhajji|bhaji|kadhi|ladoo|mysore ?pak|sattu|coconut chutney/, "chana besan chickpea"],
  [/roti|chapati|chapathi|phulka|paratha|puri|poori|naan|bread|rava|sooji|upma|semolina|dalia|pasta|sandwich|toast|bhatura|thepla|maggi|noodles|cornflakes/, "wheat gluten"],
  [/curd|raita|kadhi|paneer|ghee|butter|cheese|kheer|payasam|lassi|chaas|buttermilk|mor kuzhambu|mor curry|\bmor\b/, "milk dairy lactose"],
  [/tofu|tempeh|edamame|soya|soy\b/, "soy soya"],
];
function hiddenIngredientsOf(text){
  const t = stripNegations(String(text||"")).toLowerCase();
  return HIDDEN_INGREDIENTS.filter(([re])=>re.test(t)).map(([,w])=>w).join(" ");
}
// "(no onion, no potato)", "no ghee": what a dish leaves OUT must not count as
// what it contains.
function stripNegations(text){
  return String(text||"")
    .replace(/\((?:no|without)[^)]*\)/gi," ")
    .replace(/\b(?:no|without)\s+(?:onions?|garlic|potato(?:es)?|ghee|butter|curd|milk|cheese|eggs?)\b/gi," ");
}
function isEligible(itemText, extraText){
  if(!isAllowed(itemText, extraText)) return false;
  const diet = (profile && profile.diet) || "eggetarian";
  return dietFilter([{name:String(itemText||""), protein: extraText?String(extraText):""}], diet).length>0;
}
// Custom dishes the person typed that conflict with their own exclusions or
// diet. Never served; reported visibly instead of being silently ignored.
function getCustomConflicts(){
  const out=[];
  [profile.customBfast,profile.customLunch,profile.customDinner].forEach(list=>{
    (list||[]).forEach(n=>{
      const name=String(n||"").trim();
      if(name && !isEligible(name) && !out.includes(name)) out.push(name);
    });
  });
  return out;
}
// Last-resort filler for when avoid-list filtering would otherwise empty a
// pool entirely (e.g. a very restrictive combination of cuisine + diet +
// avoid terms). Falling back to the UNFILTERED pool in that case -- the old
// behaviour -- would show a blocked/allergen food, which item 1's "never
// show a blocked food" rule forbids outright. These are plain, widely
// allergen-free dishes; the first one not itself on the avoid list is used.
const SAFE_FALLBACK_DISHES = [
  {name:"Steamed Rice + Plain Dal + Vegetable Sabzi", protein:"dal", proteinG:8, weight:1},
  {name:"Steamed Rice + Vegetable Sabzi", protein:"", proteinG:3, weight:1},
  {name:"Plain Steamed Rice", protein:"", proteinG:2, weight:1},
];
function safeAvoidFallback(){
  const avoidList = (profile && profile.avoid) || [];
  const safe = SAFE_FALLBACK_DISHES.find(d=>isEligible(d.name,d.protein));
  return safe ? [safe] : [];
}

// Meat keywords, checked against BOTH the dish name and (when present) its
// tagged `protein` field. Bug found while adding more regional dishes: several
// real entries use a vernacular name with no English meat word in it at all
// (Meen Mulakittathu, Macher Jhol, Chingri Malai Curry, Kosha Mangsho,
// Mangshor Jhol, Kadambuttu + Koli Curry, Bangda Fry) — "meen"/"macher"/
// "chingri"/"mangsho"/"koli"/"bangda" aren't in the keyword list, so these were
// silently passing the vegetarian/vegan/jain filter despite being fish/prawn/
// mutton/chicken. Every REGIONAL_DINNER and REGIONAL_BFAST entry already tags
// its real protein correctly in the pipe-delimited suffix (e.g. `|fish|20`),
// so checking that field too closes this without having to rename every
// vernacular dish name.
// Hoisted to global scope (was previously local to dietFilter only) so
// dietMismatchInText() can reuse the exact same list — a second, separately
// maintained copy would silently drift out of sync the first time someone
// adds a vernacular meat word to only one of the two places.
const MEAT_WORDS = ["chicken","mutton","fish","prawn","keema","meat","pork",
  "duck","sausage","bacon","crab","sorpotel","pandi","beef","clam",
  // NOTE: "ham" was tried here and removed -- it's a substring of "Kuzhambu"
  // (a whole category of Tamil dishes), "Khaman," and "Panchamrit" (a dairy-
  // based festival ritual item, no meat at all), causing false positives
  // across dozens of real vegetarian/vegan dishes. Confirmed against the
  // full database: no dish actually needs "ham" to catch real ham -- it
  // never appears as an actual standalone meat word anywhere in this data.
  // Vernacular names with no English meat word anywhere in the string — the
  // protein-field check above doesn't help these because REGIONAL_LUNCH
  // entries carry no protein suffix at all (only breakfast/dinner do).
  // Confirmed safe against false positives: grepped the full dish database,
  // "koli" etc. only ever appear inside these actual meat dishes.
  "meen","macher","maach","chingri","mangsho","koli","bangda"];

// Checks free-text ingredient input (typed into "what can I cook right now")
// against the person's own set diet, deterministically -- not via the model,
// which today already proved unreliable at self-policing its own output
// under a stricter format. Reuses MEAT_WORDS above rather than a second list.
// Returns the offending word if there's a mismatch, or null if it's fine.
function dietMismatchInText(text, diet){
  const lower = (text || "").toLowerCase();
  const noMeatDiets = ["vegetarian","vegan","jain","eggetarian"];
  const noEggDiets = ["vegetarian","vegan","jain"];
  const noDairyDiets = ["vegan"];
  const DAIRY_WORDS = ["paneer","curd","cheese","milk","ghee","butter","cream","yogurt","dahi","honey"];

  if(noMeatDiets.includes(diet)){
    const hit = MEAT_WORDS.find(w => lower.includes(w));
    if(hit) return hit;
  }
  if(noEggDiets.includes(diet) && lower.includes("egg")) return "egg";
  if(noDairyDiets.includes(diet)){
    const hit = DAIRY_WORDS.find(w => lower.includes(w));
    if(hit) return hit;
  }
  return null;
}

function dietFilter(dishes, diet) {
  const d = diet || profile.diet || "eggetarian";
  const noEgg = ["vegetarian","vegan","jain"];
  const noMeat = ["vegetarian","vegan","jain","eggetarian"];
  const noDairy = ["vegan"];
  // Jain diet's defining restriction isn't just meat/egg — it's root and underground
  // vegetables (onion, garlic, potato, carrot, beetroot, radish, yam, colocasia).
  // This can't catch every case (a gravy's onion-garlic base is rarely named in the
  // dish string itself, e.g. "Chana Masala" doesn't say "onion"), but it does catch
  // every case where a root vegetable is explicitly named anywhere in the combo —
  // as a main OR as a side, which happens often ("Jeera Aloo", "Onion Salad", "Beetroot Curry").
  const jainUnsafe = ["aloo","potato","batata","bataka","onion","pyaz","kanda bhaji","garlic","lehsun",
    "carrot","gajar","beetroot","radish","mooli","yam","colocasia","arbi","sweet potato","suran"];

  return dishes.filter(item => {
    // "(no onion)" / "no ghee" labels describe what is LEFT OUT, so they must not
    // trip the very rule they satisfy (7 Oct 2026: Jain "Curd Rice (no onion)" was rejected).
    const name = stripNegations(typeof item === 'string' ? item : item.name || '').toLowerCase();
    const protein = (typeof item === 'object' && item.protein ? item.protein : '').toLowerCase();

    // Always filter meat for non-meat diets
    if (noMeat.includes(d)) {
      if (MEAT_WORDS.some(w => name.includes(w) || protein.includes(w))) return false;
    }
    // Filter eggs for vegetarian/vegan/jain. Same class of bug as MEAT_WORDS above,
    // caught by testing every dish/diet combination programmatically: "Dimer Devil"
    // and "Dimer Dalna" (dimer = Bengali for egg) and "Shakshuka" (an egg dish with
    // no English egg word in its name) all tag protein:"eggs" but have no "egg"/
    // "omelette"/"bhurji" in the name itself, so they were passing this check
    // straight through to vegetarian/vegan/jain. Checking the protein field too
    // (same pattern as the meat fix above) closes all three, plus any future dish
    // that tags eggs correctly but names them in a regional language.
    if (noEgg.includes(d)) {
      // NOTE: "anda" (Hindi/Bengali for egg) was tried here and reverted — it's
      // a substring of "Kanda" (onion), which would have wrongly stripped
      // legitimate vegetarian/vegan dishes like "Kanda Poha" and "Kanda Bhaji".
      // "dimer" (Bengali for egg) checked clean against the full dish database.
      if (name.includes("egg") || name.includes("omelette") ||
          name.includes("bhurji") || name.includes("boiled egg") ||
          name.includes("dimer") ||
          protein.includes("egg")) return false;
    }
    // Filter dairy for vegan
    if (noDairy.includes(d)) {
      // Plant milks are fine; every other milk product is not.
      const plain = name.replace(/\b(coconut|almond|soy|soya|oat|cashew|plant|rice) milk\b/g, " ").replace(/\bpeanut butter\b|\bnut butter\b|\bcocoa butter\b/g, " ");
      if (plain.includes("paneer") || plain.includes("ghee") ||
          plain.includes("butter") || plain.includes("cheese") ||
          /\b(milk|curd|yogurt|yoghurt|dahi|chaas|buttermilk|lassi|raita|cream|kheer|payasam)\b/.test(plain) ||
          plain.includes("chaas") || plain.includes("mor kuzhambu") || plain.includes("kadhi")) return false;
    }
    // Filter root vegetables / alliums for jain, wherever named in the combo
    if (d === "jain") {
      if (jainUnsafe.some(k => name.includes(k))) return false;
    }
    return true;
  });
}

// Boosts weight for dishes matching the stated daily staple (chapati/rice), and
// gently reduces weight for the opposing carb — without ever fully excluding it,
// since "staple" is a strong preference, not a hard rule like diet/allergies.
const CHAPATI_TERMS=["chapati","roti","paratha","phulka","naan","poori","puri"];
// If a custom dish is just one component (no "+"), auto-complete it into a full
// plate using the person's stated staple for THAT meal — so custom entries look
// as complete as the built-in regional combos, instead of showing up as a lone
// side dish. Same fix as applyStapleBias above: reads the per-meal field first,
// falls back to the old global profile.staple for pre-fix profiles.
function completeMeal(name, meal){
  if(name.includes("+")) return name;
  const fieldName = meal==="dinner" ? "stapleDinner" : "stapleLunch";
  const staple = (profile[fieldName] || profile.staple) === "chapati" ? "Chapati" : "Rice";
  return `${name} + ${staple} + Papad`;
}

// Boosts weight for dishes matching the stated staple (chapati/rice) for a
// SPECIFIC meal, not globally. This used to be one setting applied
// identically to both lunch and dinner — real bug, found from a real report:
// a South Indian household eating rice at lunch and chapati at dinner (an
// extremely common pattern) had no way to express that. Whatever they picked
// got forced onto both meals, crushing their actual lunch cuisine. Now reads
// profile.stapleLunch / profile.stapleDinner, each independently settable,
// falling back to the old single profile.staple for anyone who onboarded
// before this fix (so their existing behavior doesn't silently change).
function applyStapleBias(pool, meal){
  const fieldName = meal==="dinner" ? "stapleDinner" : "stapleLunch";
  const staple = profile[fieldName] || profile.staple || "both";
  if(staple==="both") return pool;
  const isChapatiDish=n=>CHAPATI_TERMS.some(t=>n.toLowerCase().includes(t));
  const isRiceDish=n=>n.toLowerCase().includes(" rice")||n.toLowerCase().endsWith("rice");
  return pool.map(d=>{
    const boostTarget = staple==="chapati" ? isChapatiDish(d.name) : isRiceDish(d.name);
    const reduceTarget = staple==="chapati" ? isRiceDish(d.name) : isChapatiDish(d.name);
    if(boostTarget) return {...d, weight:(d.weight||1)*2.5};
    if(reduceTarget) return {...d, weight:Math.max(1,(d.weight||1)*0.4)};
    return d;
  });
}

function getLunchPool(){
  const cuisines=profile.cuisine&&profile.cuisine.length?profile.cuisine:["tamil"];
  const diet=profile.diet||"eggetarian";
  if(profile.onlyCustomDishes && profile.customLunch && profile.customLunch.length){
    let customPool = profile.customLunch.map(n=>({name:completeMeal(n.trim(),"lunch"),weight:1}));
    customPool = dietFilter(customPool, diet).filter(d=>isEligible(d.name,d.protein));
    if(customPool.length) return customPool;
  }
  let pool=[];
  cuisines.forEach(c=>{
    const regional=(REGIONAL_LUNCH[c]||[]).concat(REGIONAL_LUNCH_EXTRA[c]||[]);
    regional.forEach(dish=>{
      if(!pool.find(p=>p.name===dish)) pool.push({name:dish,weight:2});
    });
  });
  if(!pool.length) pool=LUNCH_BASE.map(l=>({name:l,weight:1}));
  // Filter by diet — vegetarian/vegan/jain never see egg dishes
  if(diet==="vegetarian"||diet==="jain"){
    pool=pool.filter(d=>!d.name.toLowerCase().includes("egg")&&!d.name.toLowerCase().includes("fish")&&!d.name.toLowerCase().includes("chicken")&&!d.name.toLowerCase().includes("mutton")&&!d.name.toLowerCase().includes("prawn"));
  }
  if(diet==="vegan"){
    pool=pool.filter(d=>!d.name.toLowerCase().includes("egg")&&!d.name.toLowerCase().includes("fish")&&!d.name.toLowerCase().includes("chicken")&&!d.name.toLowerCase().includes("mutton")&&!d.name.toLowerCase().includes("prawn")&&!d.name.toLowerCase().includes("paneer")&&!d.name.toLowerCase().includes("curd")&&!d.name.toLowerCase().includes("raita")&&!d.name.toLowerCase().includes("ghee"));
  }
  if(profile.customLunch&&profile.customLunch.length){
    profile.customLunch.forEach(l=>{
      const raw=l.trim();if(!raw)return;
      const clean=completeMeal(raw,"lunch");
      const existing=pool.find(p=>p.name.toLowerCase()===clean.toLowerCase());
      if(existing) existing.weight=4;
      else pool.push({name:clean,weight:4});
    });
  }
  if(profile.heaviness==="light") pool=pool.filter(d=>!d.name.toLowerCase().includes("biryani")&&!d.name.toLowerCase().includes("bhature"));
  // Apply master diet filter
  pool = dietFilter(pool, diet);
  // Apply master diet filter as final safety net
  pool = dietFilter(pool, diet);
  pool = applyStapleBias(pool, "lunch");
  pool = filterUSUnavailable(pool);
  const neverList=getNeverList();const filtered=pool.filter(d=>isEligible(d.name,d.protein))
    .filter(d=>!neverList.some(n=>d.name.toLowerCase().includes(n)));
  // Never fall back to the unfiltered pool -- showing a blocked/allergen
  // dish because the avoid filter emptied the pool is exactly what item 1
  // forbids. Fall back to a plain, allergen-free generic dish instead.
  if(filtered.length>0) return filtered;
  const fb = safeAvoidFallback();
  return fb.length>0?fb:pool.slice(0,0);
}

function getDinnerPool(){
  const diet=profile.diet||"eggetarian";
  if(profile.onlyCustomDishes && profile.customDinner && profile.customDinner.length){
    let customPool = profile.customDinner.map(n=>({name:completeMeal(n.trim(),"dinner"),protein:"custom",proteinG:8,weight:1}));
    customPool = dietFilter(customPool, diet).filter(d=>isEligible(d.name,d.protein));
    if(customPool.length) return customPool;
  }
  if(profile.soloQuickMode==="yes"){
    let quickPool=(SOLO_QUICK_DINNER[diet]||SOLO_QUICK_DINNER.eggetarian).map(s=>{const[n,p,g]=s.split("|");return{name:n,protein:p,proteinG:parseInt(g)||6,weight:1};});
    quickPool=dietFilter(quickPool,diet).filter(d=>isEligible(d.name,d.protein));
    quickPool=filterUSUnavailable(quickPool);
    if(quickPool.length) return quickPool;
  }
  // Build pool from selected regional cuisines
  const cuisines=profile.cuisine&&profile.cuisine.length?profile.cuisine:["tamil"];
  let pool=[];
  cuisines.forEach(c=>{
    const regional=(REGIONAL_DINNER[c]||[]);
    regional.forEach(s=>{
      const[n,p,g]=s.split("|");
      if(!pool.find(x=>x.name===n)) pool.push({name:n,protein:p||"mixed",proteinG:parseInt(g)||8,weight:2});
    });
  });
  // If no regional match, fall back to base
  if(!pool.length){
    pool=(DINNER_BASE[diet]||DINNER_BASE.eggetarian).map(s=>{const[n,p,g]=s.split("|");return{name:n,protein:p,proteinG:parseInt(g)||0,weight:1};});
  }
  // Filter by diet — remove non-applicable dishes
  if(diet==="vegetarian"||diet==="jain") pool=pool.filter(d=>!d.name.toLowerCase().includes("fish")&&!d.name.toLowerCase().includes("chicken")&&!d.name.toLowerCase().includes("mutton")&&!d.name.toLowerCase().includes("prawn")&&!d.name.toLowerCase().includes("egg"));
  if(diet==="vegan") pool=pool.filter(d=>!d.name.toLowerCase().includes("fish")&&!d.name.toLowerCase().includes("chicken")&&!d.name.toLowerCase().includes("mutton")&&!d.name.toLowerCase().includes("prawn")&&!d.name.toLowerCase().includes("egg")&&!d.name.toLowerCase().includes("paneer")&&!d.name.toLowerCase().includes("curd")&&!d.name.toLowerCase().includes("ghee"));
  if(diet==="eggetarian") pool=pool.filter(d=>!d.name.toLowerCase().includes("fish")&&!d.name.toLowerCase().includes("chicken")&&!d.name.toLowerCase().includes("mutton")&&!d.name.toLowerCase().includes("prawn"));
  // Apply master diet filter as a comprehensive safety net (catches pork, duck, sausage, etc.
  // that the inline filters above don't check for)
  pool = dietFilter(pool, diet);
  if(profile.heaviness==="light") pool=pool.filter(d=>!d.name.toLowerCase().includes("biryani")&&!d.name.toLowerCase().includes("bhature")&&!d.name.toLowerCase().includes("butter"));
  // Custom dishes get highest weight
  if(profile.customDinner&&profile.customDinner.length){
    profile.customDinner.forEach(raw=>{
      const clean=raw.trim();if(!clean)return;
      const n=completeMeal(clean,"dinner");
      const existing=pool.find(p=>p.name.toLowerCase()===n.toLowerCase());
      if(existing) existing.weight=4;
      else pool.push({name:n,protein:"custom",proteinG:8,weight:4});
    });
  }
  // Add egg dinner based on egg preference
  if(diet==="eggetarian"||diet==="non-veg"){
    const ed=eggDish(profile.eggStyle,profile.eggCount,"dinner");
    if(!pool.find(p=>p.name===ed)) pool.push({name:ed,protein:"eggs",proteinG:parseInt(profile.eggCount)*6,weight:2});
  }
  // SAFETY: re-apply dietFilter after custom dinner dishes are added. Bug found
  // while double-checking a claim before it went out to real users — the earlier
  // dietFilter call above runs BEFORE this block, so a free-typed custom dinner
  // dish (e.g. someone types "Butter Chicken" into "Dinner favourites") was never
  // being checked against diet at all, unlike breakfast/lunch where the custom-
  // dish push already happens before their dietFilter call. This closes that gap
  // the same way: filter again, now that everything is in the pool.
  pool = dietFilter(pool, diet);
  pool = filterUSUnavailable(pool);
  pool = applyStapleBias(pool, "dinner");
  // Soft preference: prefer non-rice dinners if the user asked, but only if enough
  // non-rice options exist in this cuisine's pool — otherwise fall back rather than
  // starving cuisines like Goan/Northeast/Bengali that have very few non-rice dinners.
  if(profile.dinnerCarb==="no-rice"){
    const noRicePool = pool.filter(d=>!d.name.toLowerCase().includes(" rice"));
    if(noRicePool.length>=5) pool = noRicePool;
  }
  const neverList=getNeverList();const filtered=pool.filter(d=>isEligible(d.name,d.protein))
    .filter(d=>!neverList.some(n=>d.name.toLowerCase().includes(n)));
  // Never fall back to the unfiltered pool -- same safety rule as getLunchPool.
  if(filtered.length>0) return filtered;
  const fb = safeAvoidFallback();
  return fb.length>0?fb:pool.slice(0,0);
}

// Roughly how much each meal contributes to daily protein target
// (see plan.js for the actual functions)
