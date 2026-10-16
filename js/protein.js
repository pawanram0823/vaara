// Vaara — protein.js
const MEAL_PROTEIN_SHARE = {breakfast:0.28, lunch:0.35, dinner:0.32, snack:0.05};

function getEffectiveProteinTarget(){
  const meals = profile.meals || ["breakfast","lunch","dinner"];
  let share = 0;
  meals.forEach(m => { share += (MEAL_PROTEIN_SHARE[m] || 0); });
  if (share <= 0) share = 1;
  // Scale target down to only the meals being planned
  if(!profile.proteinTarget) return 0; // no target chosen yet: no gap, no top-ups
  return Math.round(profile.proteinTarget * share);
}

// ── Protein add-ons: extra FOOD layered onto the plan when the meals fall short ──
// Real bug (7 Oct 2026, reported by Pawan "from day one"): vegetarian and
// eggetarian weeks got "Protein Shake / Whey Scoop" + "Paneer Cubes" on
// EVERY day (100% of days at the default 80g target, same pair as yesterday
// 86% of the time; even at 50g, whey on 82% of days). Two causes stacked:
//   1. the meal estimates ignored the rest of the plate (rotis, rice, curd),
//      so a normal day of Indian food read as ~25g and the gap looked huge;
//   2. this picker ranked by grams, and whey simply has the biggest number,
//      so any gap over 18g resolved to whey, every day.
// Now: protein powder is never suggested unless the household says it uses
// it (profile.proteinSupplements === "yes"); the picker prefers food that
// closes the gap without overshoot, avoids repeating an item from earlier in
// the week or yesterday, and never doubles up the same base ingredient.
const PROTEIN_ADDONS = [
  {name:"Boiled Eggs (2)", g:12, diets:["eggetarian","non-veg"]},
  {name:"Egg Bhurji (2 eggs)", g:12, diets:["eggetarian","non-veg"]},
  {name:"Masala Omelette (2 eggs)", g:12, diets:["eggetarian","non-veg"]},
  {name:"Boiled Egg (1)", g:6, diets:["eggetarian","non-veg"]},
  {name:"Grilled Chicken (100g)", g:25, diets:["non-veg"]},
  {name:"Grilled Fish (100g)", g:20, diets:["non-veg"]},
  {name:"Paneer Bhurji (100g paneer)", g:17, diets:["eggetarian","vegetarian","jain"]},
  {name:"Paneer Tikka (100g paneer)", g:18, diets:["eggetarian","vegetarian","jain"]},
  {name:"Extra Katori of Dal", g:7, diets:["eggetarian","vegetarian","vegan","jain","non-veg"]},
  {name:"Moong Dal Chilla (2)", g:14, diets:["eggetarian","vegetarian","vegan"]},
  {name:"Besan Chilla (2)", g:10, diets:["eggetarian","vegetarian","vegan","jain"]},
  {name:"Sprouts Salad", g:8, diets:["eggetarian","vegetarian","vegan","non-veg"]},
  {name:"Chana Sundal (small bowl)", g:9, diets:["eggetarian","vegetarian","vegan","jain","non-veg"], regions:["south-indian","tamil","kerala","karnataka","andhra","telangana"]},
  {name:"Roasted Chana (small bowl)", g:9, diets:["eggetarian","vegetarian","vegan","jain"]},
  {name:"Rajma Chaat (small bowl)", g:9, diets:["eggetarian","vegetarian","vegan"]},
  {name:"Soya Chunks Sabzi (50g soya)", g:13, diets:["eggetarian","vegetarian","vegan"]},
  {name:"Tofu Bhurji (100g tofu)", g:12, diets:["eggetarian","vegetarian","vegan"]},
  {name:"Bowl of Curd", g:7, diets:["eggetarian","vegetarian","jain","non-veg"]},
  {name:"Hung Curd Bowl", g:11, diets:["eggetarian","vegetarian","jain"]},
  {name:"Glass of Milk", g:8, diets:["eggetarian","vegetarian","jain","non-veg"]},
  {name:"Handful of Almonds/Peanuts", g:7, diets:["eggetarian","vegetarian","vegan","jain"]},
  {name:"Peanut Chikki (2 pieces)", g:6, diets:["eggetarian","vegetarian","vegan","jain"]},
  {name:"Sattu Drink", g:15, diets:["eggetarian","vegetarian","vegan","jain"], regions:["north-indian","bihari","bengali","punjabi","rajasthani"]},
  {name:"Edamame (small bowl)", g:11, diets:["eggetarian","vegetarian","vegan","jain"], regions:["continental","asian"]},
  {name:"Hummus + Veg Sticks", g:8, diets:["eggetarian","vegetarian","vegan"], regions:["continental","mediterranean"]},
  // Supplements: only when the household says it uses protein powder.
  {name:"Protein Shake / Whey Scoop", g:24, diets:["eggetarian","vegetarian","non-veg"], supplement:true},
  {name:"Vegan Protein Shake", g:20, diets:["vegan"], supplement:true},
];

// Pick the food (one item, or two different foods) that best closes the gap.
// ctx = { weekCounts: {name: timesUsedThisWeek}, yesterday: [names] }
function getProteinAddOn(diet, gramsNeeded, ctx){
  if(gramsNeeded <= 0) return null;
  ctx = ctx || {};
  const weekCounts = ctx.weekCounts || {};
  const yesterday = ctx.yesterday || [];
  const baseCounts = ctx.baseCounts || {};
  const yesterdayBases = ctx.yesterdayBases || [];
  const cuisines = (profile && profile.cuisine) || [];
  const dayText = String(ctx.dayText || "").toLowerCase();
  // don't top up with what the day's meals already lean on (chole for breakfast -> no chana sundal)
  const inDay = b => {
    if(!dayText) return false;
    const k = {"channa":/chana|chole|channa|kadala|sundal/, "toor dal":/\bdal\b/, "eggs":/\begg/, "soya chunks":/soya/, "moong dal":/moong/, "curd":/curd|raita|dahi/}[b];
    return k ? k.test(dayText) : dayText.includes(b.split(" ")[0]);
  };
  const allowSupp = profile && profile.proteinSupplements === "yes";
  // Diet-eligible AND not on the saved avoid/allergy list (V01).
  const eligible = PROTEIN_ADDONS.filter(a => a.diets.includes(diet) && (!a.supplement || allowSupp) && isEligible(a.name));
  if(!eligible.length) return null;
  const base = a => PROTEIN_ADDON_SHOP_NAME[a.name] || a.name;
  const options = eligible.map(a => [a]);
  for(let i=0;i<eligible.length;i++) for(let j=i+1;j<eligible.length;j++){
    if(base(eligible[i]) !== base(eligible[j])) options.push([eligible[i], eligible[j]]);
  }
  let best = null, bestScore = Infinity;
  for(const combo of options){
    const sum = combo.reduce((t,a)=>t+a.g,0);
    const short = Math.max(gramsNeeded - sum, 0);
    const over = Math.max(sum - gramsNeeded - 3, 0);
    let score = short*3 + over*1.5 + (combo.length-1)*4;
    combo.forEach(a => {
      score += (weekCounts[a.name]||0) * 7;
      if(yesterday.includes(a.name)) score += 12;
      // same base ingredient (paneer tikka vs paneer bhurji) counts as a repeat too
      score += (baseCounts[base(a)]||0) * 5;
      if(yesterdayBases.includes(base(a))) score += 8;
      if(inDay(base(a))) score += 18;
      // regional foods: a small nudge toward the household's own cuisine
      if(a.regions){ score += a.regions.some(r=>cuisines.includes(r)) ? -3 : 25; }
      if(a.supplement) score += 6; // food first, even when powder is allowed
    });
    score += Math.random()*3; // variety between equally good options
    if(score < bestScore){ bestScore = score; best = combo; }
  }
  return best;
}

// Week context for the picker, from the days around this one.
function proteinAddOnContext(days, day){
  const weekCounts = {}, baseCounts = {};
  let yesterday = [];
  const baseOf = n => PROTEIN_ADDON_SHOP_NAME[n] || n;
  const list = days || [];
  const idx = list.indexOf(day);
  list.forEach((d,i) => {
    if(!d || d === day) return;
    (d.proteinAddOns||[]).forEach(a => { weekCounts[a.name] = (weekCounts[a.name]||0) + 1; baseCounts[baseOf(a.name)] = (baseCounts[baseOf(a.name)]||0) + 1; });
  });
  const prev = idx > 0 ? list[idx-1] : (idx === -1 && list.length ? list[list.length-1] : null);
  if(prev) yesterday = (prev.proteinAddOns||[]).map(a=>a.name);
  const dayText = day ? [day.bfastName, day.lunch, day.dinner, day.snack].filter(Boolean).join(" | ") : "";
  return { weekCounts, yesterday, baseCounts, yesterdayBases: yesterday.map(baseOf), dayText };
}

// Real bug (shopping list secondary item): protein top-ups generated by
// getProteinAddOn() render on the plan card ("+ Protein Top-Up") but were
// never read by renderShopping() at all -- only d.bfastProtein/dinnerProtein
// codes were. A day that needed "Boiled Eggs (2)" to hit its protein target
// showed that on screen but the eggs never made it onto the shopping list.
// This maps each add-on's display name to the plain ingredient someone would
// actually buy, so renderShopping() can fold it into the Proteins category.
const PROTEIN_ADDON_SHOP_NAME = {
  "Boiled Egg (1)": "eggs", "Boiled Eggs (2)": "eggs", "Egg Bhurji (2 eggs)": "eggs",
  "Masala Omelette (2 eggs)": "eggs", "Paneer Bhurji (100g paneer)": "paneer",
  "Paneer Tikka (100g paneer)": "paneer", "Extra Katori of Dal": "toor dal",
  "Besan Chilla (2)": "besan", "Chana Sundal (small bowl)": "channa",
  "Soya Chunks Sabzi (50g soya)": "soya chunks", "Tofu Bhurji (100g tofu)": "tofu",
  "Bowl of Curd": "curd",
  "Grilled Chicken (100g)": "chicken", "Paneer Cubes (100g)": "paneer",
  "Cottage Cheese Bhurji (100g)": "paneer", "Roasted Chana (small bowl)": "channa",
  "Sprouts Salad": "sprouts", "Handful of Almonds/Peanuts": "almonds/peanuts",
  "Greek Yoghurt (small cup)": "curd", "Protein Shake / Whey Scoop": "whey protein",
  "Vegan Protein Shake": "vegan protein powder", "Soya Chunks (50g, cooked)": "soya chunks",
  "Tofu Cubes (100g)": "tofu", "Glass of Milk": "milk", "Curd / Yoghurt (1 bowl)": "curd",
  "Moong Dal Chilla (2)": "moong dal", "Sattu Drink": "sattu", "Hung Curd Bowl": "curd",
  "Edamame (small bowl)": "edamame", "Grilled Fish (100g)": "fish",
  "Peanut Chikki (2 pieces)": "peanuts", "Rajma Chaat (small bowl)": "rajma",
  "Hummus + Veg Sticks": "hummus",
};

// ── Whole-plate protein estimates ──
// The anchor (the dal, rajma, paneer, egg...) used to be the whole estimate.
// Rotis, rice and curd counted as zero, yet cereals alone supply roughly 40-50%
// of the protein Indians actually eat. Typical per-person servings, derived
// from IFCT raw values and rounded down: 2 rotis/chapatis/a paratha ~5g, a cup
// of cooked rice ~4g, a small bowl of curd or raita ~3g, a spoon of peanut
// chutney ~2g. Still estimates, shown with "~".
const PLATE_GRAINS = /\b(roti|rotis|chapati|chapatis|chapathi|phulka|phulkas|rotli|rotla|bhakri|thepla|theplas|paratha|parathas|kulcha|naan|bhature|bhatura|poori|pooris|puri|puris|luchi|kulchas|parotta)\b/;
const PLATE_RICE = /\b(rice|chawal|annam|choru)\b/;
const PLATE_DAIRY = /\b(curd|dahi|raita|yoghurt|yogurt|chaas|buttermilk)\b/;
const GRAIN_ANCHOR_CODES = ["mixed grain","bajra","ragi","jowar","oats","rava","semiya","wheat","custom","sabudana","poha"];

// Protein from everything on the plate except the anchor.
// anchorKey: what the anchor already counts ("curd", a grain code, "staple"...)
function plateExtrasG(text, anchorKey){
  if(!text) return 0;
  const parts = String(text).toLowerCase().split("+").map(x=>x.trim()).filter(Boolean);
  const anchorIsGrain = !anchorKey || anchorKey === "staple" || GRAIN_ANCHOR_CODES.includes(anchorKey);
  let g = 0;
  parts.forEach((part, i) => {
    const one = /biryani|pulao|khichdi|pongal|bisi\s*bele|fried rice/.test(part); // one-pot: anchor covers it
    if(i === 0){
      // the main item's own bread counts unless the anchor already is the grain
      if(!anchorIsGrain && !one && PLATE_GRAINS.test(part)) g += 5;
      return;
    }
    if(one) return;
    if(PLATE_GRAINS.test(part)) g += 5;
    else if(PLATE_RICE.test(part) && !/curd rice|lemon rice|tamarind rice|coconut rice/.test(part)) g += 4;
    if(PLATE_DAIRY.test(part) && anchorKey !== "curd") g += 3;
    if(/peanut/.test(part) && anchorKey !== "peanuts") g += 2;
  });
  return g;
}

