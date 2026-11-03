"use strict";
// 100 communal-meal menus, built from the school's own shape:
//   a roti, idli or dosa with one vegetable subji and one chutney or sambar,
//   or rice or millet with one dal or curry and one subji,
//   then curd and one variety of fruit.
// Every vegetable is cooked, nothing is fried, nothing has sugar or refined flour.
// The amounts are per child, raw as bought, for a child of 3 to 6. The meal function
// scales them to the class and scans every menu against the school's rules again,
// so a menu that breaks a rule can never be shown even if someone edits this list.
// No AI is involved, so the menus appear straight away.

const I = (name, unit, perChild) => ({ name, unit, perChild });
const D = (dish, group, tag, ...ingredients) => ({ dish, group, tag, ingredients });

// Idli, dosa and rotis (group "roti")
const TIFFIN = [
  D("Idli", "roti", "rice", I("idli rice", "g", 25), I("urad dal", "g", 8)),
  D("Millet idli", "roti", "millet", I("foxtail millet", "g", 20), I("urad dal", "g", 8)),
  D("Plain dosa", "roti", "rice", I("dosa rice", "g", 25), I("urad dal", "g", 8), I("sesame oil", "ml", 2)),
  D("Ragi dosa", "roti", "ragi", I("ragi flour", "g", 20), I("urad dal", "g", 6), I("sesame oil", "ml", 2)),
  D("Adai", "roti", "dal", I("toor dal", "g", 8), I("chana dal", "g", 6), I("rice", "g", 10), I("sesame oil", "ml", 2)),
  D("Pesarattu", "roti", "moong", I("whole green gram", "g", 22), I("rice", "g", 4), I("ginger", "g", 1), I("sesame oil", "ml", 2)),
  D("Whole wheat chapati", "roti", "wheat", I("whole wheat flour", "g", 30), I("sesame oil", "ml", 1)),
  D("Jowar roti", "roti", "jowar", I("jowar flour", "g", 30)),
  D("Vegetable uttapam", "roti", "rice", I("dosa rice", "g", 22), I("urad dal", "g", 7), I("carrot", "g", 10), I("sesame oil", "ml", 2)),
  D("Bajra roti", "roti", "bajra", I("bajra flour", "g", 30)),
];

// Rice and millet (group "rice"). self: already holds its dal, so it needs no curry. curd: curd is inside.
const RICE = [
  D("Steamed rice", "rice", "rice", I("rice", "g", 35)),
  D("Red rice", "rice", "rice", I("red rice", "g", 35)),
  D("Foxtail millet rice", "rice", "millet", I("foxtail millet", "g", 30)),
  D("Little millet rice", "rice", "millet", I("little millet", "g", 30)),
  D("Lemon rice", "rice", "rice", I("rice", "g", 30), I("lemon juice", "ml", 3), I("curry leaves", "g", 1), I("sesame oil", "ml", 2)),
  D("Vegetable pulao", "rice", "rice", I("rice", "g", 28), I("carrot", "g", 10), I("green peas", "g", 10), I("beans", "g", 8), I("ghee", "ml", 2)),
  D("Tomato rice", "rice", "rice", I("rice", "g", 30), I("tomato", "g", 20), I("sesame oil", "ml", 2)),
];
const SELF = [
  Object.assign(D("Moong dal khichdi", "rice", "moong", I("rice", "g", 20), I("moong dal", "g", 15), I("carrot", "g", 8), I("ghee", "ml", 2)), { self: true }),
  Object.assign(D("Ven pongal", "rice", "moong", I("rice", "g", 20), I("moong dal", "g", 12), I("ghee", "ml", 3), I("pepper", "g", 0.2)), { self: true }),
  Object.assign(D("Curd rice", "rice", "rice", I("rice", "g", 30), I("curd", "ml", 50), I("curry leaves", "g", 1)), { self: true, curd: true }),
];

// Dals and curries (group "curry")
const CURRY = [
  D("Sambar", "curry", "toor", I("toor dal", "g", 15), I("pumpkin", "g", 20), I("carrot", "g", 10), I("tamarind", "g", 1.5), I("sambar powder", "g", 1)),
  D("Plain dal", "curry", "toor", I("toor dal", "g", 18), I("ghee", "ml", 1)),
  D("Moong dal", "curry", "moong", I("moong dal", "g", 18), I("ghee", "ml", 1)),
  D("Palak dal", "curry", "spinach", I("toor dal", "g", 15), I("spinach", "g", 25)),
  D("Bottle gourd kootu", "curry", "gourd", I("moong dal", "g", 10), I("bottle gourd", "g", 40), I("coconut", "g", 5)),
  D("Rajma curry", "curry", "rajma", I("rajma", "g", 18), I("tomato", "g", 15), I("onion", "g", 8), I("sesame oil", "ml", 2)),
  D("Chana masala", "curry", "chickpea", I("chickpeas", "g", 20), I("tomato", "g", 15), I("onion", "g", 8), I("sesame oil", "ml", 2)),
  D("Vegetable kurma", "curry", "mixed", I("carrot", "g", 15), I("beans", "g", 12), I("green peas", "g", 8), I("potato", "g", 15), I("coconut", "g", 8), I("roasted gram", "g", 2)),
  D("Black-eyed pea curry", "curry", "lobia", I("black-eyed peas", "g", 18), I("coconut", "g", 5), I("sesame oil", "ml", 1)),
  D("Tomato rasam", "curry", "tomato", I("toor dal", "g", 5), I("tomato", "g", 20), I("tamarind", "g", 1)),
];

// Cooked vegetables (group "side")
const SUBJI = [
  D("Carrot and beans poriyal", "side", "carrot", I("carrot", "g", 25), I("beans", "g", 20), I("coconut", "g", 5), I("sesame oil", "ml", 1)),
  D("Cabbage poriyal", "side", "cabbage", I("cabbage", "g", 40), I("moong dal", "g", 3), I("coconut", "g", 5)),
  D("Beetroot poriyal", "side", "beetroot", I("beetroot", "g", 40), I("coconut", "g", 5)),
  D("Pumpkin sabzi", "side", "pumpkin", I("pumpkin", "g", 45), I("sesame oil", "ml", 1)),
  D("Cauliflower and peas sabzi", "side", "cauliflower", I("cauliflower", "g", 45), I("green peas", "g", 8), I("sesame oil", "ml", 1)),
  D("Bhindi sabzi", "side", "okra", I("okra", "g", 40), I("sesame oil", "ml", 1)),
  D("Bottle gourd sabzi", "side", "gourd", I("bottle gourd", "g", 50), I("chana dal", "g", 3)),
  D("Potato and peas sabzi", "side", "potato", I("potato", "g", 35), I("green peas", "g", 10), I("sesame oil", "ml", 1)),
  D("Spinach poriyal", "side", "spinach", I("spinach", "g", 40), I("moong dal", "g", 4), I("coconut", "g", 5)),
  D("Mixed vegetable sabzi", "side", "mixed", I("carrot", "g", 15), I("beans", "g", 15), I("green peas", "g", 8), I("potato", "g", 12), I("sesame oil", "ml", 1)),
  D("Brinjal sabzi", "side", "brinjal", I("brinjal", "g", 40), I("sesame oil", "ml", 1)),
  D("Raw banana poriyal", "side", "plantain", I("raw banana", "g", 40), I("coconut", "g", 5)),
  D("Sweet potato sabzi", "side", "sweetpotato", I("sweet potato", "g", 45)),
];

// Chutneys, and sambar for the tiffin menus (group "side" or "curry")
const CHUTNEY = [
  D("Coconut chutney", "side", "coconut", I("coconut", "g", 10), I("roasted gram", "g", 3), I("ginger", "g", 0.5)),
  D("Mint and coriander chutney", "side", "mint", I("mint leaves", "g", 5), I("coriander leaves", "g", 5), I("coconut", "g", 6)),
  D("Cooked tomato chutney", "side", "tomato", I("tomato", "g", 25), I("onion", "g", 5), I("sesame oil", "ml", 1)),
  D("Coriander chutney", "side", "coriander", I("coriander leaves", "g", 8), I("coconut", "g", 6), I("roasted gram", "g", 2)),
  D("Beetroot chutney", "side", "beetroot", I("beetroot", "g", 25), I("coconut", "g", 5), I("sesame oil", "ml", 1)),
];

const CURD = D("Curd", "curd", "curd", I("curd", "ml", 50));
const FRUIT = [
  D("Banana", "fruit", "fruit", I("banana", "count", 0.5)),
  D("Papaya", "fruit", "fruit", I("papaya", "g", 45)),
  D("Apple", "fruit", "fruit", I("apple", "count", 0.4)),
  D("Pomegranate", "fruit", "fruit", I("pomegranate", "g", 30)),
  D("Guava", "fruit", "fruit", I("guava", "g", 45)),
  D("Watermelon", "fruit", "fruit", I("watermelon", "g", 60)),
  D("Pear", "fruit", "fruit", I("pear", "count", 0.4)),
  D("Orange", "fruit", "fruit", I("orange", "count", 0.5)),
  D("Muskmelon", "fruit", "fruit", I("muskmelon", "g", 50)),
  D("Grapes", "fruit", "fruit", I("grapes", "g", 30)),
  D("Sweet lime", "fruit", "fruit", I("sweet lime", "count", 0.5)),
  D("Chikoo", "fruit", "fruit", I("chikoo", "count", 0.5)),
];

// Months each fruit or vegetable is at its best in Bangalore (1 = January). Anything not listed is available all year.
// These are for suggestions only, and are worth a second look by a parent who shops for the school lunch.
const SEASON = {
  guava: [9, 10, 11, 12, 1, 2], pomegranate: [9, 10, 11, 12, 1, 2], apple: [8, 9, 10, 11, 12, 1], orange: [11, 12, 1, 2],
  "sweet lime": [9, 10, 11, 12, 1], chikoo: [10, 11, 12, 1, 2, 3], pear: [7, 8, 9, 10], watermelon: [3, 4, 5, 6], muskmelon: [3, 4, 5, 6],
  grapes: [12, 1, 2, 3, 4],
  "green peas": [11, 12, 1, 2, 3], cauliflower: [10, 11, 12, 1, 2, 3], "sweet potato": [10, 11, 12, 1, 2],
};
const inSeason = (name, month) => !SEASON[name] || SEASON[name].includes(month);
const FRUIT_NAMES = FRUIT.map(f => f.ingredients[0].name);
// What to show as "in season now": the seasonal fruit and vegetables for this month, not the year-round ones.
function seasonNow(month) {
  const fruit = FRUIT_NAMES.filter(n => SEASON[n] && SEASON[n].includes(month));
  const veg = ["green peas", "cauliflower", "sweet potato"].filter(n => SEASON[n].includes(month));
  return { fruit, veg };
}

const lc = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const strip = (d) => ({ dish: d.dish, group: d.group, ingredients: d.ingredients });

function make(parts, fruit, withCurd) {
  const items = parts.map(strip);
  if (withCurd) items.push(strip(CURD));
  items.push(strip(fruit));
  const main = parts.map((p, i) => i ? lc(p.dish) : p.dish);
  const name = main.length > 1 ? main.slice(0, -1).join(", ") + " and " + main[main.length - 1] : main[0];
  return { name: name.slice(0, 60), items };
}
const sameTag = (a, b) => a.tag === b.tag;

function build() {
  // Every pairing that makes sense: no two dishes built on the same main ingredient.
  const tiffin = [];
  for (const t of TIFFIN) for (const s of SUBJI) for (const c of CHUTNEY.concat(CURRY.filter(x => x.dish === "Sambar"))) {
    if (sameTag(s, c) || (s.tag === "pumpkin" && c.dish === "Sambar") || (s.tag === "carrot" && c.dish === "Sambar")) continue;
    tiffin.push([t, s, c]);
  }
  const rice = [];
  for (const r of RICE) for (const c of CURRY) for (const s of SUBJI) {
    if (sameTag(s, c) || sameTag(r, c) && r.tag !== "rice") continue;
    if ((c.dish === "Sambar" || c.dish === "Tomato rasam") && (s.tag === "pumpkin" || s.tag === "tomato")) continue;
    rice.push([r, c, s]);
  }
  const selfs = [];
  for (const r of SELF) for (const s of SUBJI.concat(CHUTNEY)) if (!sameTag(r, s)) selfs.push([r, s]);

  const out = [];
  const seen = new Set();
  // Walk each list with a stride that is coprime to its length, so the menus differ from each other
  // in every part and not just the last one. 50 tiffin, 40 rice, 10 one-pot.
  const take = (list, n, stride, make1) => {
    let i = 0, got = 0, tries = 0;
    while (got < n && tries < list.length * 2) {
      const combo = list[(i * stride) % list.length];
      const m = make1(combo, out.length);
      if (!seen.has(m.name)) { seen.add(m.name); out.push(m); got++; }
      i++; tries++;
    }
  };
  take(tiffin, 50, 37, (c, k) => make(c, FRUIT[k % FRUIT.length], true));
  take(rice, 40, 211, (c, k) => make(c, FRUIT[(k + 3) % FRUIT.length], true));
  take(selfs, 10, 7, (c, k) => make(c, FRUIT[(k + 5) % FRUIT.length], !c[0].curd));
  return out;
}

const MENUS = build();

// The fruit for a menu is swapped for an in-season one when needed. A menu with an out-of-season vegetable is dropped.
function menusForMonth(month) {
  const fruitNow = FRUIT.filter(f => inSeason(f.ingredients[0].name, month));
  let k = 0;
  const out = [];
  for (const m of MENUS) {
    const veg = m.items.some(it => it.group !== "fruit" && it.ingredients.some(g => !inSeason(g.name, month)));
    if (veg) continue;
    const last = m.items[m.items.length - 1];
    if (last.group === "fruit" && !inSeason(last.ingredients[0].name, month) && fruitNow.length) {
      const f = fruitNow[k++ % fruitNow.length];
      out.push({ name: m.name, items: m.items.slice(0, -1).concat([strip(f)]) });
    } else out.push(m);
  }
  return out;
}
module.exports = { MENUS, menusForMonth, seasonNow, inSeason };
