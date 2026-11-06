"use strict";
// Communal meals the classes have actually had, copied from the parents' own WhatsApp posts.
// Add a line here each time a new one is posted. Nothing else needs to change.
//
// `dishes` is what was served, as the parent wrote it (shown nowhere yet, kept as the record).
// `avoid` is the short list of words that make a menu a repeat. It leaves out the staples every
// meal has (roti, rice, dal, curd, ghee, chutney), because those words sit in most of the 100
// library menus and would make the list useless.
// Only when a parent ticks "leave out what the school has had lately" are menus with a recent word put last.
// It is a convenience, off by default. It never hides a menu, so there are always three.

const HISTORY = [
  { date: "2026-10-29", classroom: "Paarijatha", from: "Adam's",
    dishes: ["Mixed vegetables", "Ghee roti", "Dal", "Rice", "Curd", "Watermelon"],
    avoid: ["mixed vegetable", "watermelon"] },
  { date: "2026-10-29", classroom: "Brahmakamala", from: "Sai Samhita",
    dishes: ["Sauteed cauliflower", "Chole and ghee rice", "Idly and chutney", "Curd", "Watermelon"],
    avoid: ["cauliflower", "chole", "idli", "watermelon"] },
  { date: "2026-11-02", classroom: "Paarijatha", from: "Shubhashree's home",
    dishes: ["Mix roti with ghee", "Capsicum and matar paneer curry", "Veg pulao", "Raita", "Curd", "Banana"],
    avoid: ["capsicum", "matar paneer", "pulao", "raita", "banana"] },
  { date: "2026-11-03", classroom: "Brahmakamala", from: "Farah's home",
    dishes: ["Roti with ghee", "Mixed vegetable kurma", "Rice", "Tomato rasam, curd and ghee", "Pomegranate"],
    avoid: ["kurma", "rasam", "pomegranate"] },
  { date: "2026-11-03", classroom: "Paarijatha", from: "Ayra's home",
    dishes: ["Ghee roti, paneer burji", "White rice, sambar, ghee", "Curd", "Watermelon"],
    avoid: ["paneer", "burji", "sambar", "watermelon"] },
  { date: "2026-11-04", classroom: "Paarijatha", from: "Varad's home",
    dishes: ["Idiyappam, green peas curry (has coconut)", "Veg pulao, palak dal (red lentil)", "Curd", "Watermelon"],
    avoid: ["idiyappam", "palak", "pulao", "watermelon"] },
];

const WINDOW_DAYS = 14; // older than this and it no longer counts as "lately"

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
