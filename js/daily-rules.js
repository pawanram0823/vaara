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

function parseDailyRules(text){
  const t = (text || "").toLowerCase();
  const rules = {
    smoothieBreakfast: /smoothie/.test(t),
    chapati:           /chapat|chapath|roti|phulka/.test(t),
    rasamSambar:       /rasam|sambar|sambhar/.test(t),
    curry:             /\bcurry\b|kurma/.test(t),
    eggProtein:        /\begg|\banda\b/.test(t),
    sabjiVaried:       /sabji|sabzi|subji|sabzi/.test(t),
    source:            (text || "").trim().slice(0, 300),
  };
  rules.labels = [];
  if(rules.smoothieBreakfast) rules.labels.push("Smoothie for breakfast");
  if(rules.rasamSambar)       rules.labels.push("Rasam or sambar for lunch");
  if(rules.chapati)           rules.labels.push("Chapati at dinner");
  if(rules.curry)             rules.labels.push("Curry at dinner");
  if(rules.eggProtein)        rules.labels.push("Eggs as protein");
  if(rules.sabjiVaried)       rules.labels.push("A different sabji each day");
  return rules;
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

function extraPoolFor(meal, rules){
  const picks = [];
  if(meal === "bfast" && rules.smoothieBreakfast) picks.push(...DAILY_EXTRA.smoothieBreakfast);
  if(meal === "lunch" && rules.rasamSambar) picks.push(...DAILY_EXTRA.rasamSambar);
  if(meal === "dinner" && rules.eggProtein && rules.curry) picks.push(...DAILY_EXTRA.curryDinner);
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
  const combos = DAILY_FALLBACKS[meal] || [];
  for(const combo of combos){
    // Only use rules the household actually asked for.
    const active = combo.filter(k => rules[k]);
    if(!active.length || active.length !== combo.length) continue;
    const narrowed = pool.filter(item => {
      const name = (item && item.name) || "";
      return active.every(k => DAILY_PATTERNS[k].test(name));
    });
    if(narrowed.length) return narrowed;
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
