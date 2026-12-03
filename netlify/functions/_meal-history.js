"use strict";
// Communal meals the classes have actually had: the dishes only. No class, no family, no name,
// so nothing here points back to who cooked (Pawan's rule, 18 Nov 2026).
// Add a line here each time a new one is posted. Nothing else needs to change.
//
// `dishes` is what was served, as the parent wrote it (shown nowhere yet, kept as the record).
// `avoid` is the short list of words that make a menu a repeat. It leaves out the staples every
// meal has (roti, rice, dal, curd, ghee, chutney), because those words sit in most of the 100
// library menus and would make the list useless.
// Only when a parent ticks "leave out what the school has had lately" are menus with a recent word put last.
// It is a convenience, off by default. It never hides a menu, so there are always three.

const HISTORY = [
  { date: "2026-10-29",
    dishes: ["Mixed vegetables", "Ghee roti", "Dal", "Rice", "Curd", "Watermelon"],
    avoid: ["mixed vegetable", "watermelon"] },
  { date: "2026-10-29",
    dishes: ["Sauteed cauliflower", "Chole and ghee rice", "Idly and chutney", "Curd", "Watermelon"],
    avoid: ["cauliflower", "chole", "idli", "watermelon"] },
  { date: "2026-11-02",
    dishes: ["Mix roti with ghee", "Capsicum and matar paneer curry", "Veg pulao", "Raita", "Curd", "Banana"],
    avoid: ["capsicum", "matar paneer", "pulao", "raita", "banana"] },
  { date: "2026-11-03",
    dishes: ["Roti with ghee", "Mixed vegetable kurma", "Rice", "Tomato rasam, curd and ghee", "Pomegranate"],
    avoid: ["kurma", "rasam", "pomegranate"] },
  { date: "2026-11-03",
    dishes: ["Ghee roti, paneer burji", "White rice, sambar, ghee", "Curd", "Watermelon"],
    avoid: ["paneer", "burji", "sambar", "watermelon"] },
  { date: "2026-11-04",
    dishes: ["Idiyappam, green peas curry (has coconut)", "Veg pulao, palak dal (red lentil)", "Curd", "Watermelon"],
    avoid: ["idiyappam", "palak", "pulao", "watermelon"] },
  { date: "2026-11-18",
    dishes: ["Beetroot roti", "Palak paneer", "Tomato methi rice", "Beans and carrot stir fry", "Curd", "Apples"],
    avoid: ["beetroot", "palak", "paneer", "methi", "beans", "apple"] },
  { date: "2026-11-18",
    dishes: ["Phulkas", "Palak paneer", "White rice", "Drumstick sambar", "Curd", "Persimmon"],
    avoid: ["palak", "paneer", "drumstick", "sambar", "persimmon"] },
  { date: "2026-11-18",
    dishes: ["Kadabu", "Huruli palya", "Huruli (horse gram) saaru", "Rice", "Curd", "Orange"],
    avoid: ["kadabu", "huruli", "horse gram", "saaru", "orange"] },
  { date: "2026-11-18",
    dishes: ["Mini dosa", "Veg stew", "Jeera rice", "Sprouts dal", "Curd", "Strawberry"],
    avoid: ["dosa", "stew", "jeera", "sprouts", "strawberry"] },
  { date: "2026-11-18",
    dishes: ["Button idli and chutney", "Small onion sambar", "Mixed vegetable and paneer curry", "Pulav", "Curd", "Apples"],
    avoid: ["idli", "sambar", "mixed vegetable", "paneer", "pulao", "pulav", "apple"] },
  { date: "2026-11-27",
    dishes: ["Idli", "Sambar", "Coconut chutney", "Vegetable pulao", "Chickpea sundal", "Curd", "Bananas"],
    avoid: ["idli", "sambar", "coconut chutney", "pulao", "chickpea", "sundal", "banana"] },
  { date: "2026-11-27",
    dishes: ["Ghee phulka", "Aloo matar sabzi in tomato gravy", "Plain rice", "Dal palak", "Curd", "Bananas"],
    avoid: ["phulka", "aloo matar", "palak", "banana"] },
  { date: "2026-11-30",
    dishes: ["Chapati with ghee", "Paneer curry", "Vegetable pulao", "Curd", "Grapes"],
    avoid: ["paneer", "pulao", "grapes"] },
  { date: "2026-11-30",
    dishes: ["Aloo matar", "Ghee roti", "Black masoor dal", "Ghee rice", "Curd", "Orange"],
    avoid: ["aloo matar", "masoor", "orange"] },
  { date: "2026-12-03",
    dishes: ["Dosa", "Coconut chutney", "Channa curry", "Plain rice", "Curd", "Watermelon"],
    avoid: ["dosa", "coconut chutney", "channa", "chana", "watermelon"] },
  { date: "2026-12-03",
    dishes: ["Choley", "Rice", "Bittergourd", "Ghee phulka", "Curd", "Apples"],
    avoid: ["chole", "choley", "bittergourd", "bitter gourd", "karela", "phulka", "apple"] },
];

const WINDOW_DAYS = 21; // three weeks (Pawan, 18 Nov 2026); older than this and it no longer counts as "lately"

function todayIST() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()); // YYYY-MM-DD
}

// The words to push down, from meals served in the last WINDOW_DAYS days up to `today`.
function recentAvoid(today) {
  const now = Date.parse((today || todayIST()) + "T00:00:00Z");
  if (!isFinite(now)) return [];
  const seen = new Set();
  HISTORY.forEach(h => {
    const age = (now - Date.parse(h.date + "T00:00:00Z")) / 86400000;
    if (age >= 0 && age <= WINDOW_DAYS) h.avoid.forEach(w => seen.add(w));
  });
  return Array.from(seen);
}

module.exports = { HISTORY, WINDOW_DAYS, recentAvoid, todayIST };
