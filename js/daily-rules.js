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

function parseDailyRules(text){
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
  // Generic items: every recognised food the household asked for, with its meals.
  const LEGACY = ["smoothie", "rasam", "chapati", "curry", "egg", "sabji"];
  rules.items = DISH_WORDS.filter(w => !LEGACY.includes(w.key) && w.re.test(t) && !isNegated(t, w.key))
                          .map(w => ({ key: w.key, re: w.re.source, meals: w.meals }));
  rules.negated = NEGATABLE.filter(k => isNegated(t, k));
  rules.unrecognized = findUnrecognized(t);
  rules.labels = [];
  if(rules.smoothieBreakfast) rules.labels.push("Smoothie for breakfast");
  if(rules.rasamSambar)       rules.labels.push("Rasam or sambar for lunch");
  if(rules.chapati)           rules.labels.push("Chapati at dinner");
  if(rules.curry)             rules.labels.push("Curry at dinner");
  if(rules.eggProtein)        rules.labels.push("Eggs as protein");
  if(rules.sabjiVaried)       rules.labels.push("A different sabji each day");
  rules.items.forEach(it => { if(!rules.labels.some(l => l.toLowerCase().includes(it.key))) rules.labels.push(it.key[0].toUpperCase() + it.key.slice(1) + " daily"); });
  rules.negated.forEach(k => rules.labels.push("No " + k));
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
  vegCurryDinner: [
    "Mixed Veg Kurma + 2 Chapati + Raita|dal|10", "Aloo Gobi Curry + 2 Chapati + Salad|dal|8",
    "Chana Masala Curry + 2 Roti + Salad|dal|12", "Dum Aloo Curry + 2 Chapati + Raita|dal|8",
    "Mushroom Curry + 2 Roti + Salad|dal|8", "Bhindi Curry + 2 Chapati + Raita|dal|6",
    "Soya Chunks Curry + 2 Roti + Sliced Onion|dal|14", "Lauki Curry + 2 Chapati + Salad|dal|6",
  ],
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

// Variants for the generic items (poha, idli, dal...). Same "dish + side|protein|g" format.
const DAILY_EXTRA_BY_KEY = {
  poha:    ["Kanda Poha + Peanuts|peanuts|8","Batata Poha + Sev|dal|6","Vegetable Poha + Lemon|dal|6","Poha + Curd|milk|8","Poha Upma + Chutney|dal|6","Kanda Poha + Sev|dal|6","Methi Poha + Curd|milk|8","Poha Chivda + Tea|dal|6","Sabudana Poha + Peanuts|peanuts|8"],
  idli:    ["Idli + Drumstick Sambar|dal|8","Idli + Coconut Chutney|dal|6","Rava Idli + Chutney|dal|6","Idli + Podi|dal|6"],
  dosa:    ["Masala Dosa + Chutney|dal|6","Plain Dosa + Vendakkai Sambar|dal|8","Rava Dosa + Chutney|dal|6","Onion Dosa + Chutney|dal|6"],
  dal:     ["Toor Dal + Rice + Salad|dal|12","Moong Dal + Rice + Pickle|dal|12","Masoor Dal + Rice + Papad|dal|12","Dal Tadka + Rice + Salad|dal|12","Dal Fry + 2 Roti + Salad|dal|12"],
  paneer:  ["Paneer Bhurji + 2 Roti + Salad|paneer|18","Paneer Butter Masala + 2 Roti + Salad|paneer|18","Matar Paneer + 2 Chapati + Raita|paneer|18","Palak Paneer + Rice + Salad|paneer|18"],
  chicken: ["Chicken Curry + 2 Roti + Salad|chicken|24","Chicken Masala + 2 Chapati + Raita|chicken|24","Chicken Kurma + 2 Roti + Onion|chicken|24","Chicken Curry + Rice + Salad|chicken|24","Pepper Chicken Curry + 2 Chapati + Salad|chicken|24","Chicken Chettinad Curry + 2 Roti + Salad|chicken|24","Chicken Kurma + 3 Chapati + Cucumber|chicken|26"],
  fish:    ["Fish Curry + Rice + Salad|fish|22","Fish Fry + Rice + Salad|fish|22"],
  rice:    ["Lemon Rice + Curd|rice|6","Curd Rice + Pickle|dal|8","Tomato Rice + Raita|dal|8","Vegetable Pulao + Raita|dal|8"],
};

function extraPoolFor(meal, rules){
  const picks = [];
  if(meal === "bfast" && rules.smoothieBreakfast) picks.push(...DAILY_EXTRA.smoothieBreakfast);
  if(meal === "lunch" && rules.rasamSambar) picks.push(...DAILY_EXTRA.rasamSambar);
  if(meal === "dinner" && rules.eggProtein && rules.curry) picks.push(...DAILY_EXTRA.curryDinner);
  if(meal === "dinner" && rules.curry) picks.push(...DAILY_EXTRA.vegCurryDinner);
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
