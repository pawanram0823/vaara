// Vaara — daily-rules.js
// "Fixed daily" rules a household types in their own words, e.g.
//   "smoothie daily, chapathi daily, a different sabji daily,
//    one rasam or sambhar and curry daily, protein in the form of eggs"
// These are plain keyword matches (no AI call), so they work offline and
// are easy to see and fix. Each rule only ever narrows the existing meal
// pools; if nothing in a pool matches (e.g. eggs for a vegetarian house),
// the rule quietly steps back and the normal pool is used. Diet safety is
// untouched: the diet filters inside getBfastPool/getLunchPool/getDinnerPool
// run first, and these rules only pick among what those already allow.

// Any food a household can name. Each entry says which meals it can show up
// in, and the pattern used to recognise it in a dish name. Anything typed that
// is not here is reported back to the household, never silently dropped.
const DISH_WORDS = [
  { key: "smoothie", re: /smoothie/i,                 meals: ["bfast"] },
  { key: "idli",     re: /idli/i,                    meals: ["bfast"] },
  { key: "dosa",     re: /dosa|dosai/i,              meals: ["bfast", "lunch"] },
  { key: "poha",     re: /poha|pohe/i,               meals: ["bfast"] },
  { key: "upma",     re: /upma|uppittu/i,            meals: ["bfast"] },
  { key: "oats",     re: /\boats?\b/i,               meals: ["bfast"] },
  { key: "paratha",  re: /paratha|paratha/i,         meals: ["bfast", "dinner"] },
  { key: "sabji",    re: /sabji|sabzi|subji|subzi/i, meals: ["lunch", "dinner"] },
  { key: "dal",      re: /\bdal\b|dhal|daal/i,       meals: ["lunch", "dinner"] },
  { key: "rasam",    re: /rasam|sambar|sambhar/i,    meals: ["lunch"] },
  { key: "rice",     re: /\brice\b|pulao|biryani|khichdi|pongal/i, meals: ["lunch"] },
  { key: "paneer",   re: /paneer/i,                  meals: ["lunch", "dinner"] },
  { key: "chicken",  re: /chicken/i,                 meals: ["lunch", "dinner"] },
  { key: "fish",     re: /\bfish\b/i,                meals: ["lunch", "dinner"] },
  { key: "mutton",   re: /mutton|lamb/i,             meals: ["lunch", "dinner"] },
  { key: "egg",      re: /\begg|\banda\b/i,          meals: ["bfast", "dinner"] },
  { key: "curry",    re: /\bcurry\b|kurma/i,         meals: ["lunch", "dinner"] },
  { key: "chapati",  re: /chapat|chapath|roti|phulka/i, meals: ["lunch", "dinner"] },
  { key: "bread",    re: /bread|toast/i,             meals: ["bfast"] },
];
const NEGATABLE = ["rice", "bread", "chapati", "egg", "chicken", "fish", "mutton", "paneer", "dal", "curry"];

// Words that carry no food meaning, so they don't count as "didn't follow".
const FILLER = new Set(("a an the and or of for with at in on to from one two three different new some " +
  "every each daily day everyday weekly protein form eat eating have having want wants also plus only " +
  "breakfast lunch dinner meal meals food foods house home family please pls make give some").split(" "));

// `off` is an optional list of rule ids the person switched off with Undo on the
// "Here's what I understood" card ("smoothieBreakfast", "item:idli", "neg:rice", ...).
// Without it this behaves exactly as before.
function parseDailyRules(text, off){
  const offSet = new Set(off || []);
  const raw = (text || "");
  const t = raw.toLowerCase();
  const rules = {
    smoothieBreakfast: /smoothie/.test(t),
    chapati:           /chapat|chapath|roti|phulka/.test(t),
    rasamSambar:       /rasam|sambar|sambhar/.test(t),
    curry:             /\bcurry\b|kurma/.test(t),
    eggProtein:        /\begg|\banda\b/.test(t),
    sabjiVaried:       /sabji|sabzi|subji|subzi/.test(t),
    source:            raw.trim().slice(0, 300),
  };
  ["smoothieBreakfast", "chapati", "rasamSambar", "curry", "eggProtein", "sabjiVaried"].forEach(k => { if(offSet.has(k)) rules[k] = false; });
  // Generic items: every recognised food the household asked for, with its meals.
  const LEGACY = ["smoothie", "rasam", "chapati", "curry", "egg", "sabji"];
  rules.items = DISH_WORDS.filter(w => !LEGACY.includes(w.key) && w.re.test(t) && !isNegated(t, w.key) && !offSet.has("item:" + w.key))
                          .map(w => ({ key: w.key, re: w.re.source, meals: w.meals }));
  rules.negated = NEGATABLE.filter(k => isNegated(t, k) && !offSet.has("neg:" + k));
  rules.unrecognized = findUnrecognized(t);
  rules.labels = [];
  rules.entries = []; // same list with a stable id each, so the card can offer Undo per line
  const add = (id, label) => { rules.labels.push(label); rules.entries.push({ id, label }); };
  if(rules.smoothieBreakfast) add("smoothieBreakfast", "Smoothie for breakfast");
  if(rules.rasamSambar)       add("rasamSambar", "Rasam or sambar for lunch");
  if(rules.chapati)           add("chapati", "Chapati at dinner");
  if(rules.curry)             add("curry", "Curry at dinner");
  if(rules.eggProtein)        add("eggProtein", "Eggs as protein");
  if(rules.sabjiVaried)       add("sabjiVaried", "A different sabji each day");
  rules.items.forEach(it => { if(!rules.labels.some(l => l.toLowerCase().includes(it.key))) add("item:" + it.key, it.key[0].toUpperCase() + it.key.slice(1) + " daily"); });
  rules.negated.forEach(k => add("neg:" + k, "No " + k));
  return rules;
}

// "no rice", "no bread" ... (only the whole word following "no")
function isNegated(t, key){
  const w = DISH_WORDS.find(x => x.key === key);
  const pat = w ? w.re.source : key;
  return new RegExp("\\bno\\s+(?:more\\s+)?(?:" + pat + ")", "i").test(t);
}

// Phrases the household asked for daily/every day that nothing recognises.
function findUnrecognized(t){
  const out = [];
  const re = /((?:[a-z]+\s+){0,3}?[a-z]+)\s+(?:daily|every day|everyday|weekly)/g;
  let m;
  while((m = re.exec(t))){
    const words = m[1].split(/\s+/).filter(x => x && !FILLER.has(x));
    if(!words.length) continue;
    const phrase = words.join(" ");
    const known = DISH_WORDS.some(w => w.re.test(phrase)) || /sabji|sabzi|curry|roti|chapat|rasam|sambar|egg|smoothie/.test(phrase);
    if(!known) out.push(phrase);
  }
  return [...new Set(out)];
}

// Dinner tries the strictest combination first, then relaxes one rule at a time.
const DAILY_FALLBACKS = {
  bfast: [
    ["smoothieBreakfast"],
  ],
  lunch: [
    ["rasamSambar"],
  ],
  // Eggs are the protein the household asked for, so they come before
  // curry/chapati-only dinners (which would drop eggs entirely).
  dinner: [
    ["eggProtein", "curry", "chapati"],
    ["eggProtein", "curry"],
    ["eggProtein", "chapati"],
    ["eggProtein"],
    ["curry", "chapati"],
    ["curry"],
    ["chapati"],
  ],
};

const DAILY_PATTERNS = {
  smoothieBreakfast: /smoothie/i,
  rasamSambar:       /rasam|sambar|sambhar/i,
  chapati:           /chapat|chapath|roti|phulka/i,
  curry:             /curry|kurma/i,
  eggProtein:        /egg/i,
};

// Egg curry isn't in the dinner pool by default (only plain egg dishes are),
// so add one when the household asked for eggs AND curry. Only for diets that
// eat eggs, and it still goes through the normal diet filter.

// Extra dishes so the rules can actually vary day to day. The existing pools
// only have a handful of smoothies, rasam/sambar lunches and egg curries, which
// would repeat within a week. Each entry follows the same "dish + side" name
// pattern as the rest of the app, so the same diet and eligibility filters apply.
const DAILY_EXTRA = {
  smoothieBreakfast: [
    "Banana Smoothie + Bread|milk|8", "Banana Oats Smoothie|oats/milk|10",
    "Mango Smoothie + Toast|milk|8", "Papaya Smoothie + Bread|milk|8",
    "Mixed Fruit Smoothie + Nuts|peanuts|9", "Banana Smoothie + Peanut Butter Toast|peanuts|10",
    "Spinach Banana Smoothie + Nuts|peanuts|9", "Chikoo Smoothie + Bread|milk|8",
    "Dates Almond Smoothie|nuts|10", "Apple Oats Smoothie|oats/milk|10",
  ],
  rasamSambar: (() => {
    const bases = [["Tomato Rasam","dal",4],["Pepper Rasam","dal",4],["Lemon Rasam","dal",4],
                   ["Drumstick Sambar","dal",6],["Mixed Vegetable Sambar","dal",6],["Vendakkai Sambar","dal",6]];
    const sabjis = ["Potato Fry","Beans Poriyal","Carrot Poriyal","Cabbage Kootu","Beetroot Poriyal",
                    "Bhindi Fry","Brinjal Fry","Cauliflower Poriyal","Snake Gourd Poriyal","Drumstick Poriyal"];
    const out = [];
    bases.forEach(([b, p, g]) => sabjis.forEach(s => out.push(`${b} + Rice + ${s} + Papad|${p}|${g}`)));
    return out;
  })(),
  curryDinner: [
    "Egg Curry + 2 Roti + Salad|eggs|18", "Egg Kurma + 2 Chapati + Raita|eggs|18",
    "Egg Curry + 2 Chapati + Cucumber Raita|eggs|18", "Egg Kurma + 2 Roti + Sliced Onion|eggs|18",
    "Egg Curry + 3 Chapati + Onion Salad|eggs|20", "Egg Tomato Curry + 2 Chapati + Salad|eggs|18",
    "Egg Pepper Curry + 2 Roti + Salad|eggs|18", "Egg Onion Curry + 2 Chapati + Salad|eggs|18",
    "Egg Curry + 2 Roti + Carrot Salad|eggs|18",
    "Egg Coconut Curry + 2 Chapati + Salad|eggs|18", "Egg Peas Curry + 2 Chapati + Salad|eggs|18",
    "Boiled Egg Curry + 2 Chapati + Salad|eggs|18", "Egg Kurma + 3 Roti + Cucumber|eggs|20",
  ],
};

// Built from existing dish parts (mains x bread or rice x side), so a thin
// category gets a full week of variety without hand-writing every combination.
// Same "dish + side|protein|grams" format; the diet filter still applies.
function buildCombos(mains, forms, sides, protein, g){
  const out = [];
  mains.forEach((m, i) => {
    out.push(`${m} + ${forms[i % forms.length]} + ${sides[i % sides.length]}|${protein}|${g}`);
    out.push(`${m} + ${forms[(i + 1) % forms.length]} + ${sides[(i + 2) % sides.length]}|${protein}|${g}`);
  });
  return out;
}
const ROTI_FORMS = ["2 Roti", "2 Chapati", "Rice"];
const COMBO_SIDES = ["Salad", "Raita", "Sliced Onion", "Cucumber Raita", "Papad", "Pickle"];
const GENERATED_BY_KEY = {
  chicken: buildCombos(["Chicken Curry","Chicken Masala Curry","Chicken Kurma","Pepper Chicken Curry","Chicken Chettinad Curry","Chicken Gravy Curry","Chicken Dry Fry","Kozhi Varuval"], ROTI_FORMS, COMBO_SIDES, "chicken", 24),
  mutton:  buildCombos(["Mutton Curry","Mutton Masala Curry","Mutton Kurma","Mutton Pepper Fry"], ROTI_FORMS, COMBO_SIDES, "mutton", 24),
  fish:    buildCombos(["Fish Curry","Fish Masala Curry","Fish Fry","Fish Pepper Fry","Fish Moilee"], ["Rice","Rice","2 Roti"], COMBO_SIDES, "fish", 22),
  paneer:  buildCombos(["Paneer Butter Masala","Paneer Bhurji","Matar Paneer","Palak Paneer","Kadai Paneer","Paneer Tikka Masala","Paneer Capsicum Masala"], ROTI_FORMS, COMBO_SIDES, "paneer", 18),
  dal:     buildCombos(["Dal Tadka","Toor Dal","Moong Dal","Masoor Dal","Dal Fry","Dal Palak","Chana Dal"], ROTI_FORMS, COMBO_SIDES, "dal", 12),
};
const VEG_CURRY_MAINS = ["Mixed Veg Kurma","Aloo Gobi Curry","Chana Masala Curry","Dum Aloo Curry","Mushroom Curry","Bhindi Curry","Lauki Curry","Methi Malai Curry","Kadhi Curry"];
DAILY_EXTRA.vegCurryDinner = buildCombos(VEG_CURRY_MAINS, ["2 Chapati","2 Roti"], COMBO_SIDES, "dal", 10);
// Roti dinners that stand on their own, for "chapati daily" on any cuisine (vegetarian, so all diets keep them).
DAILY_EXTRA.chapatiMeals = [
  "2 Roti + Dal Tadka + Salad|dal|12","2 Roti + Mixed Veg Curry + Raita|dal|10","2 Chapati + Paneer Butter Masala|paneer|16",
  "2 Roti + Chana Masala + Onion|chickpea|14","2 Chapati + Aloo Matar + Curd|dal|10","2 Roti + Bhindi Masala + Salad|atta|8",
  "2 Chapati + Rajma + Rice|rajma|15","2 Roti + Palak Paneer + Salad|paneer|16","2 Chapati + Lauki Kofta + Raita|dal|10",
  "2 Roti + Veg Kurma + Salad|dal|10","2 Chapati + Dal Fry + Papad|dal|12","2 Roti + Aloo Gobi + Curd|atta|8",
];

// Variants for the generic items (poha, idli, dal...). Same "dish + side|protein|g" format.
const DAILY_EXTRA_BY_KEY = {
  poha:    ["Kanda Poha + Peanuts|peanuts|8","Batata Poha + Sev|dal|6","Vegetable Poha + Lemon|dal|6","Poha + Curd|milk|8","Poha Upma + Chutney|dal|6","Kanda Poha + Sev|dal|6","Methi Poha + Curd|milk|8","Poha Chivda + Tea|dal|6","Sabudana Poha + Peanuts|peanuts|8"],
  idli:    ["Idli + Drumstick Sambar|dal|8","Idli + Coconut Chutney|dal|6","Rava Idli + Chutney|dal|6","Idli + Podi|dal|6","Idli + Tomato Chutney|dal|6","Mini Idli + Tiffin Sambar|dal|8","Kanchipuram Idli + Chutney|dal|7","Thatte Idli + Sagu|dal|8","Ragi Idli + Drumstick Sambar|ragi|8"],
  dosa:    ["Masala Dosa + Chutney|dal|6","Plain Dosa + Vendakkai Sambar|dal|8","Rava Dosa + Chutney|dal|6","Onion Dosa + Chutney|dal|6","Set Dosa + Veg Sagu|dal|8","Neer Dosa + Chutney|rice|6","Ragi Dosa + Chutney|ragi|6","Wheat Dosa + Mixed Veg Sambar|wheat|7","Ghee Roast Dosa + Chutney|dal|6"],
  upma:    ["Rava Upma + Coconut Chutney|rava|6","Vegetable Upma + Peanuts|rava|8","Semiya Upma + Carrot|rava|6","Wheat Upma + Beans|wheat|7","Vermicelli Upma + Chutney|rava|6","Aval Upma + Peanuts|poha|7","Oats Upma + Veggies|oats|8","Masala Rava Upma + Curd|rava|8","Tomato Upma + Chutney|rava|6"],
  oats:    ["Masala Oats + Veggies|oats|8","Oats Upma + Peanuts|oats|9","Oats Pongal + Pepper|oats|8","Vegetable Oats Khichdi|oats|9","Oats Dosa + Chutney|oats|8","Oats Idli + Tiffin Sambar|oats|9","Savoury Oats + Curd|oats/milk|10","Oats Porridge + Banana|oats/milk|10","Oats Adai + Chutney|oats|9"],
  paratha: ["Aloo Paratha + Curd|atta|8","Gobi Paratha + Curd|atta|8","Methi Paratha + Curd|atta|8","Paneer Paratha + Curd|paneer|14","Mixed Veg Paratha + Raita|atta|8","Mooli Paratha + Curd|atta|8","Beetroot Paratha + Curd|atta|8","Palak Paratha + Curd|atta|8","Dal Paratha + Pickle|dal|10"],
  bread:   ["Veg Bread Sandwich + Chutney|mixed veg|6","Masala Bread Toast|atta|6","Paneer Bread Toast|paneer|14","Chutney Bread Toast|mixed veg|6","Grilled Bread Sandwich|mixed veg|7","Bread Upma + Peanuts|atta|8","Corn Bread Toast|corn|7","Cucumber Bread Sandwich|mixed veg|6","Bread Poha + Peanuts|atta|8"],
  dal: GENERATED_BY_KEY.dal,
  mutton: GENERATED_BY_KEY.mutton,
  paneer: GENERATED_BY_KEY.paneer,
  chicken: GENERATED_BY_KEY.chicken,
  fish: GENERATED_BY_KEY.fish,
  rice:    ["Lemon Rice + Curd|rice|6","Curd Rice + Pickle|dal|8","Tomato Rice + Raita|dal|8","Vegetable Pulao + Raita|dal|8","Bisi Bele Rice + Raita|dal|10","Jeera Rice + Dal Tadka|dal|10","Coconut Rice + Papad|rice|6","Vegetable Khichdi + Curd|mixed dal|10","Curd Rice + Mango Pickle|milk|8"],
};

// Different ways to cook the same eggs, each with chapati. The egg count is the household's own.
function eggDinnerVariants(){
  const n = Math.max(1, Math.min(6, parseInt(profile && profile.eggCount, 10) || 3));
  const g = n * 6;
  return [
    `${n}-Egg Masala Omelette + 2 Chapati|eggs|${g}`,
    `Egg Bhurji (${n} eggs) + 2 Chapati|eggs|${g}`,
    `${n}-Egg Onion Omelette + 2 Chapati + Raita|eggs|${g}`,
    `${n} Boiled Eggs Masala + 2 Chapati|eggs|${g}`,
    `${n}-Egg Pepper Scramble + 2 Chapati|eggs|${g}`,
    `Egg Tomato Bhurji (${n} eggs) + 2 Chapati + Raita|eggs|${g}`,
    `${n}-Egg Capsicum Omelette + 2 Chapati|eggs|${g}`,
    `Egg Podimas (${n} eggs) + 2 Chapati|eggs|${g}`,
    `Egg Masala Fry (${n} eggs) + 2 Chapati|eggs|${g}`,
    `${n}-Egg Spinach Omelette + 2 Chapati + Raita|eggs|${g}`,
  ];
}

function extraPoolFor(meal, rules){
  const picks = [];
  if(meal === "bfast" && rules.smoothieBreakfast) picks.push(...DAILY_EXTRA.smoothieBreakfast);
  if(meal === "lunch" && rules.rasamSambar) picks.push(...DAILY_EXTRA.rasamSambar);
  if(meal === "dinner" && rules.eggProtein && rules.curry) picks.push(...DAILY_EXTRA.curryDinner);
  if(meal === "dinner" && rules.curry) picks.push(...DAILY_EXTRA.vegCurryDinner);
  // "Chapati daily" needs enough roti dinners whatever the cuisine. Continental and a few
  // others carry almost none, so the rule used to collapse the week to one dish. These are
  // cuisine-neutral and vegetarian, so every diet keeps them. Egg-and-chapati weeks filter
  // these out via the combo step and keep eggDinnerVariants, which is what that rule wants.
  if((meal === "dinner" || meal === "lunch") && rules.chapati && !rules.eggProtein) picks.push(...DAILY_EXTRA.chapatiMeals);
  // "Eggs daily" (with or without chapati) used to leave ONE egg dish in the pool, so the same
  // dinner showed on all seven days. These give a full week of different egg dinners.
  if(meal === "dinner" && rules.eggProtein && !rules.curry) picks.push(...eggDinnerVariants());
  (rules.items || []).forEach(it => {
    if((it.meals || []).includes(meal) && DAILY_EXTRA_BY_KEY[it.key]) picks.push(...DAILY_EXTRA_BY_KEY[it.key]);
  });
  const diet = profile.diet || "eggetarian";
  return picks.map(x => {
    const [name, protein, g] = x.split("|");
    return { name, protein, proteinG: parseInt(g) || 8, weight: 2 };
  }).filter(item => {
    const okDiet = typeof dietFilter === "function" ? dietFilter([item], diet).length > 0 : true;
    const okEligible = typeof isEligible === "function" ? isEligible(item.name, item.protein) : true;
    return okDiet && okEligible;
  });
}

function applyDailyRules(pool, meal){
  const rules = (typeof profile !== "undefined" && profile && profile.dailyRules) || null;
  if(!rules || !Array.isArray(pool) || !pool.length) return pool;
  const extra = extraPoolFor(meal, rules);
  if(extra.length){
    const seen = new Set(pool.map(x => x.name));
    pool = pool.concat(extra.filter(x => !seen.has(x.name)));
  }
  // 1) The original dinner/lunch/breakfast combinations decide first.
  const combos = DAILY_FALLBACKS[meal] || [];
  for(const combo of combos){
    const active = combo.filter(k => rules[k]);
    if(!active.length || active.length !== combo.length) continue;
    const narrowed = pool.filter(item => {
      const name = (item && item.name) || "";
      return active.every(k => DAILY_PATTERNS[k].test(name));
    });
    if(narrowed.length){ pool = narrowed; break; }
  }
  // 2) Any other food the household named narrows what's left, but only when
  //    something still matches, so a rule can never empty a meal or override 1).
  const mealItems = (rules.items || []).filter(it => (it.meals || []).includes(meal));
  for(const it of mealItems){
    const re = new RegExp(it.re, "i");
    const narrowed = pool.filter(x => re.test((x && x.name) || ""));
    if(narrowed.length) pool = narrowed;
  }
  // 3) "No rice", "no bread"... remove them when there is something else to pick.
  for(const k of (rules.negated || [])){
    const w = DISH_WORDS.find(x => x.key === k);
    if(!w) continue;
    const kept = pool.filter(x => !w.re.test((x && x.name) || ""));
    if(kept.length) pool = kept;
  }
  return pool;
}

// Wrap the pool builders once, so the planner, regenerate and every other
// caller all see the same rules without changing their code.
(function wrapPools(){
  const wrap = (fnName, meal) => {
    const orig = window[fnName];
    if(typeof orig !== "function") return;
    window[fnName] = function(){ return applyDailyRules(orig.apply(this, arguments), meal); };
  };
  wrap("getBfastPool", "bfast");
  wrap("getLunchPool", "lunch");
  wrap("getDinnerPool", "dinner");
})();


// "skip breakfast", "I don't need lunch planned", "dinner is sorted": meals the household does not want
// Vaara to plan. Plain keyword matching, like the daily rules. "don't skip dinner" is not a skip.
function parseSkippedMeals(text){
  const t = (text || "").toLowerCase();
  const M = "(breakfast|lunch|dinner)";
  const found = new Set();
  const lead = new RegExp("\\b(skip|skipping|ignore|exclude|without|no need(?: to plan| for| of)?|(?:don'?t|do not) (?:need|want|have to plan|plan|worry about|have to worry about|need to plan)|not (?:planning|needing)|no)\\s+(?:the |my |our |any )?" + M, "g");
  let m;
  while((m = lead.exec(t))){
    const before = t.slice(Math.max(0, m.index - 10), m.index);
    if(/^(skip|skipping)$/.test(m[1]) && /(don'?t|do not|never|not)\s*$/.test(before)) continue;
    found.add(m[2]);
  }
  const trail = new RegExp("\\b" + M + "\\s+(?:is|are)\\s+(?:already\\s+)?(?:sorted|covered|taken care of|handled|done|fixed)", "g");
  while((m = trail.exec(t))) found.add(m[1]);
  return ["breakfast", "lunch", "dinner"].filter(x => found.has(x));
}
