// Vaara — autocomplete.js
function autocompletedish(val) {
  if (!val) return null;
  const key = val.toLowerCase().trim();
  for (const k in DISH_LOOKUP) {
    if (key.includes(k)) return DISH_LOOKUP[k];
  }
  return null;
}

// ═══════ TIFFIN DATABASE ═══════
const TIFFIN_DB = {
  toddler: {
    eggetarian: [
      {box:"Egg Sandwich Triangles + Banana slices + Milk", protein:"eggs", g:14, note:"Cut small, no crust"},
      {box:"Soft Idli + Coconut Chutney + Fruit pieces", protein:"dal-based", g:8, note:"Bite-sized idlis work best"},
      {box:"Mashed Dal + Soft Rice + Ghee + Banana", protein:"dal", g:10, note:"Mix well, easy to eat"},
      {box:"Scrambled Egg + Soft Roti strips + Fruit", protein:"eggs", g:14, note:"Roti strips easy to hold"},
      {box:"Semiya Upma + Boiled Egg + Fruit", protein:"eggs/semiya", g:16, note:"Cool before packing"},
    ],
    vegetarian: [
      {box:"Soft Idli + Coconut Chutney + Banana", protein:"dal-based", g:8, note:"Bite-sized idlis"},
      {box:"Mashed Dal + Soft Rice + Ghee", protein:"dal", g:10, note:"Easy to eat"},
      {box:"Paneer Cubes + Roti strips + Fruit", protein:"paneer", g:12, note:"Soft paneer only"},
      {box:"Semiya Upma + Fruit pieces", protein:"semiya", g:5, note:"Cool before packing"},
      {box:"Curd Rice + Mango Pickle + Banana", protein:"curd", g:6, note:"Soothing and easy"},
    ],
    vegan: [
      {box:"Soft Idli + Coconut Chutney + Banana", protein:"dal-based", g:8, note:"Bite-sized"},
      {box:"Mashed Dal + Soft Rice + Coconut Oil", protein:"dal", g:10, note:"Easy to eat"},
      {box:"Semiya Upma + Fruit pieces", protein:"semiya", g:5, note:"Cool before packing"},
      {box:"Peanut Butter Toast + Banana + Fruit", protein:"peanuts", g:8, note:"Cut small"},
      {box:"Poha + Peanuts + Fruit", protein:"peanuts", g:7, note:"Soft and easy"},
    ],
  },
  young: {
    eggetarian: [
      {box:"Egg Paratha Roll + Cucumber sticks + Fruit", protein:"eggs", g:18, note:"Roll tight, easy to carry"},
      {box:"Mini Idli + Sambar in small box + Apple slices", protein:"dal-based", g:8, note:"Pack sambar separately"},
      {box:"Upma + Boiled Egg + Fruit", protein:"eggs/rava", g:16, note:"Filling and quick"},
      {box:"Veg Sandwich + Boiled Egg + Banana", protein:"eggs", g:16, note:"Whole wheat bread"},
      {box:"Curd Rice + Pickle + Boiled Egg + Fruit", protein:"eggs/curd", g:14, note:"Cool and refreshing"},
      {box:"Pasta + Cheese + Veggies", protein:"cheese", g:10, note:"Kids love this"},
      {box:"Poha + Peanuts + Boiled Egg", protein:"eggs/peanuts", g:16, note:"Quick to make"},
      {box:"Chapati Roll + Paneer Bhurji + Fruit", protein:"paneer", g:14, note:"Roll tight"},
    ],
    vegetarian: [
      {box:"Paneer Paratha + Curd + Apple slices", protein:"paneer", g:14, note:"Filling and popular"},
      {box:"Mini Idli + Sambar in small box + Fruit", protein:"dal-based", g:8, note:"Pack sambar separately"},
      {box:"Veg Sandwich + Cheese + Banana", protein:"cheese", g:10, note:"Whole wheat bread"},
      {box:"Curd Rice + Pickle + Fruit", protein:"curd", g:6, note:"Soothing, no heating needed"},
      {box:"Pasta + Cheese + Veggies", protein:"cheese", g:10, note:"Kids love this"},
      {box:"Upma + Peanuts + Fruit", protein:"peanuts", g:9, note:"Quick to make"},
      {box:"Chapati Roll + Paneer Bhurji + Fruit", protein:"paneer", g:14, note:"Roll tight"},
      {box:"Rajma Rice Wrap + Curd + Fruit", protein:"rajma", g:12, note:"Filling"},
    ],
    vegan: [
      {box:"Peanut Butter Sandwich + Banana + Fruit", protein:"peanuts", g:9, note:"Quick and loved by kids"},
      {box:"Poha + Peanuts + Apple slices", protein:"peanuts", g:9, note:"No heating needed"},
      {box:"Veg Upma + Peanuts + Fruit", protein:"peanuts", g:9, note:"Quick to make"},
      {box:"Rajma Rice + Sliced Veggies + Fruit", protein:"rajma", g:12, note:"Pack in insulated box"},
      {box:"Chapati + Masoor Dal + Fruit", protein:"dal", g:10, note:"Simple and filling"},
    ],
  },
  preteen: {
    eggetarian: [
      {box:"Egg Fried Rice + Veggies + Fruit", protein:"eggs", g:16, note:"Pack warm in insulated box"},
      {box:"Paneer Wrap + Egg + Salad", protein:"paneer/eggs", g:20, note:"Protein packed"},
      {box:"Noodles + Boiled Egg + Fruit", protein:"eggs", g:14, note:"Kids favourite"},
      {box:"Rajma Rice + Boiled Egg + Salad", protein:"eggs/rajma", g:20, note:"Filling"},
      {box:"Channa Pulao + Boiled Egg + Raita", protein:"eggs/channa", g:20, note:"Complete meal"},
      {box:"Egg Sandwich + Salad + Fruit", protein:"eggs", g:16, note:"Quick to make"},
      {box:"Curd Rice + Pickle + Boiled Egg + Fruit", protein:"eggs/curd", g:14, note:"No heating needed"},
      {box:"Pasta + Egg + Veggies + Fruit", protein:"eggs", g:16, note:"Kids love this"},
    ],
    vegetarian: [
      {box:"Paneer Fried Rice + Salad + Fruit", protein:"paneer", g:14, note:"Pack warm"},
      {box:"Rajma Rice + Raita + Salad", protein:"rajma", g:12, note:"Filling and protein-rich"},
      {box:"Channa Pulao + Raita + Fruit", protein:"channa", g:12, note:"Complete meal"},
      {box:"Pasta + Paneer + Veggies", protein:"paneer", g:14, note:"Kids favourite"},
      {box:"Noodles + Tofu/Paneer + Veggies", protein:"paneer", g:14, note:"Popular choice"},
      {box:"Sandwich + Cheese + Salad + Fruit", protein:"cheese", g:10, note:"Quick and easy"},
      {box:"Curd Rice + Pickle + Fruit", protein:"curd", g:6, note:"No heating needed"},
      {box:"Dal Paratha + Curd + Pickle + Fruit", protein:"dal", g:12, note:"Filling"},
    ],
    vegan: [
      {box:"Rajma Rice + Salad + Fruit", protein:"rajma", g:12, note:"Filling"},
      {box:"Channa Pulao + Salad + Fruit", protein:"channa", g:12, note:"Complete"},
      {box:"Noodles + Tofu + Veggies", protein:"tofu", g:14, note:"Popular"},
      {box:"Peanut Butter Sandwich + Banana + Fruit", protein:"peanuts", g:9, note:"Quick"},
      {box:"Dal Paratha + Pickle + Fruit", protein:"dal", g:10, note:"Filling"},
    ],
  },
};

let tiffinAge = "young";
let tiffinDiet = "eggetarian";
// Real bug: the "Dietary preference" chip here was hardcoded to Eggetarian
// in both the markup and this variable, with nothing ever syncing it to the
// household's actual diet. A vegetarian or vegan family opening Kids Lunch
// for the first time silently got an eggetarian tiffin week unless they
// happened to notice and re-click the right chip themselves. Tracked so the
// auto-sync below only runs until the parent makes their own choice -- after
// that, their pick is respected on every later visit, same tab session.
let tiffinDietUserSet = false;

// Maps the household's actual diet (getEffectiveDiet()'s vocabulary) onto
// the three options Kids Lunch actually has content for. Jain and non-veg
// have no dedicated tiffin pool -- vegetarian and eggetarian are the closest
// safe supersets respectively, same reasoning as elsewhere in the app where
// a stricter/more specific diet falls back to its nearest neighbour rather
// than silently defaulting to the most permissive option (eggetarian).
