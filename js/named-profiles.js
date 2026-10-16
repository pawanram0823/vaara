// Vaara — named-profiles.js
function usePawanDefaults(){
  document.getElementById("ob-bf").value = PAWAN_PROFILE.customBfast.join(", ");
  document.getElementById("ob-lu").value = PAWAN_PROFILE.customLunch.join(", ");
  document.getElementById("ob-di").value = PAWAN_PROFILE.customDinner.join(", ");
  document.getElementById("ob-av").value = PAWAN_PROFILE.avoid.join(", ");
}

// ── Per-name full-profile store, purely local to this browser/device.
// Distinct from email restore (which is for a NEW device) — this is for the
// same device being shared by multiple people (family, or testing multiple
// personas). Typing a name that's been fully onboarded before offers to skip
// straight into the app with everything restored — diet, cuisine, staple,
// city, servings, dishes, all of it — not just pre-filled dish text.
function getNamedProfiles(){
  try { return JSON.parse(localStorage.getItem("vaara_named_profiles")||"{}"); } catch(e){ return {}; }
}
function saveNamedProfile(profileToSave){
  if(!profileToSave || !profileToSave.name || !profileToSave.name.trim()) return;
  try {
    const key = profileToSave.name.trim().toLowerCase();
    const profiles = getNamedProfiles();
    profiles[key] = profileToSave;
    localStorage.setItem("vaara_named_profiles", JSON.stringify(profiles));
  } catch(e){}
}
function checkNamedDishHistory(name){
  const wrap = document.getElementById("named-shortcut-wrap");
  if(!wrap) return;
  const key = (name||"").trim().toLowerCase();
  if(!key){ wrap.style.display="none"; wrap.innerHTML=""; return; }
  const profiles = getNamedProfiles();
  const entry = profiles[key];
  if(entry){
    wrap.style.display="block";
    wrap.innerHTML = `<button style="width:100%;padding:10px;background:var(--accent-light);color:var(--accent);border:1px solid var(--accent);border-radius:10px;font-size:13px;font-weight:700;cursor:pointer" onclick="useNamedDishHistory('${key.replace(/'/g,"\\'")}')">⚡ See ${entry.name}'s saved dishes and preferences</button>`;
  } else {
    wrap.style.display="none";
    wrap.innerHTML="";
  }
}
function useNamedDishHistory(key){
  const profiles = getNamedProfiles();
  const entry = profiles[key];
  if(!entry) return;
  profile = entry;
  try { localStorage.setItem("vaara_profile", JSON.stringify(profile)); } catch(e){}
  toast("Welcome back, "+entry.name+" ✓");
  launchApp();
}

// ═══════ YOUTUBE VIDEO LINKS ═══════
// FIX: this used to force a single creator's name ("hebbar kitchen") into
// nearly every fallback search -- kerala, tamil, karnataka, gujarati, and the
// default (which "south-indian," the actual default profile value, silently
// fell into) all pointed to the same channel. That's not curation, it's an
// accidental monoculture, and it actively hurts result quality since one
// generalist channel doesn't have the best video for every regional dish.
// Fallback search is now neutral -- cuisine descriptor + dish name -- and lets
// YouTube's own ranking surface the right video. CURATED_VIDEOS below is
// separate, deliberate hand-picked curation for anchor dishes and is untouched.
const CUISINE_SEARCH_TERM = {
  kerala: "kerala",
  tamil: "tamil style",
  karnataka: "karnataka style",
  andhra: "andhra style",
  "north-indian": "north indian",
  "south-indian": "south indian",
  maharashtrian: "maharashtrian style",
  gujarati: "gujarati style",
  bengali: "bengali style",
  continental: "",
  default: "indian",
};

// Curated specific videos for top dishes (you add more over time)
const CURATED_VIDEOS = {
  "palak paneer": "https://www.youtube.com/results?search_query=hebbar+kitchen+palak+paneer+recipe",
  "dal tadka": "https://www.youtube.com/results?search_query=hebbar+kitchen+dal+tadka+recipe",
  "rajma": "https://www.youtube.com/results?search_query=hebbar+kitchen+rajma+recipe",
  "channa masala": "https://www.youtube.com/results?search_query=hebbar+kitchen+channa+masala+recipe",
  "paneer butter masala": "https://www.youtube.com/results?search_query=hebbar+kitchen+paneer+butter+masala",
  "egg curry": "https://www.youtube.com/results?search_query=egg+curry+indian+recipe",
  "egg bhurji": "https://www.youtube.com/results?search_query=hebbar+kitchen+egg+bhurji",
  "sambar": "https://www.youtube.com/results?search_query=hebbar+kitchen+sambar+recipe",
  "rasam": "https://www.youtube.com/results?search_query=hebbar+kitchen+rasam+recipe",
  "idli": "https://www.youtube.com/results?search_query=hebbar+kitchen+idli+recipe",
  "dosa": "https://www.youtube.com/results?search_query=hebbar+kitchen+dosa+recipe",
  "upma": "https://www.youtube.com/results?search_query=hebbar+kitchen+upma+recipe",
  "poha": "https://www.youtube.com/results?search_query=hebbar+kitchen+poha+recipe",
  "biryani": "https://www.youtube.com/results?search_query=ranveer+brar+biryani+recipe",
  "pulao": "https://www.youtube.com/results?search_query=hebbar+kitchen+pulao+recipe",
  "dal makhani": "https://www.youtube.com/results?search_query=ranveer+brar+dal+makhani",
  "chole": "https://www.youtube.com/results?search_query=ranveer+brar+chole+recipe",
  "aloo paratha": "https://www.youtube.com/results?search_query=ranveer+brar+aloo+paratha",
  "khichdi": "https://www.youtube.com/results?search_query=hebbar+kitchen+khichdi+recipe",
  "avial": "https://www.youtube.com/results?search_query=hebbar+kitchen+avial+recipe",
  "fish curry": "https://www.youtube.com/results?search_query=kerala+fish+curry+recipe",
  "chicken curry": "https://www.youtube.com/results?search_query=ranveer+brar+chicken+curry",
  "moong dal": "https://www.youtube.com/results?search_query=hebbar+kitchen+moong+dal+recipe",
  "pongal": "https://www.youtube.com/results?search_query=hebbar+kitchen+pongal+recipe",
  "bisibelebath": "https://www.youtube.com/results?search_query=hebbar+kitchen+bisi+bele+bath",
  "kadhi": "https://www.youtube.com/results?search_query=ranveer+brar+kadhi+recipe",
  "pasta": "https://www.youtube.com/results?search_query=indian+style+pasta+recipe",
  "noodles": "https://www.youtube.com/results?search_query=hebbar+kitchen+noodles+recipe",
  "paneer tikka": "https://www.youtube.com/results?search_query=ranveer+brar+paneer+tikka",
  "soya chunks": "https://www.youtube.com/results?search_query=hebbar+kitchen+soya+chunks+curry",
};

// ═══════ RECIPE INGREDIENT LISTS (for "Add to grocery list" from a recipe) ═══════
// Curated for the top ~20 anchor dishes (matching CURATED_VIDEOS keys where possible).
// Ingredients here are the RECIPE's own ingredients (spices, aromatics, core items) —
// distinct from the weekly-plan shopping list, which is derived from combo dish names.
const INGREDIENT_LISTS = {
  "palak paneer": ["Spinach","Paneer","Onion","Tomato","Ginger","Garlic","Green chilli","Garam masala","Cream"],
  "dal tadka": ["Toor dal","Onion","Tomato","Ginger","Garlic","Cumin seeds","Mustard seeds","Ghee","Green chilli","Coriander leaves"],
  "rajma": ["Rajma (kidney beans)","Onion","Tomato","Ginger-garlic paste","Garam masala","Bay leaf","Cumin seeds","Coriander leaves"],
  "channa masala": ["Chickpeas (channa)","Onion","Tomato","Ginger-garlic paste","Channa masala powder","Amchur","Coriander leaves"],
  "paneer butter masala": ["Paneer","Butter","Cashews","Tomato","Onion","Cream","Kasuri methi","Ginger-garlic paste"],
  "egg curry": ["Eggs","Onion","Tomato","Ginger-garlic paste","Coconut (optional)","Garam masala","Coriander leaves"],
  "egg bhurji": ["Eggs","Onion","Tomato","Green chilli","Turmeric","Coriander leaves"],
  "sambar": ["Toor dal","Drumstick","Tomato","Tamarind","Sambar powder","Shallots","Curry leaves","Mustard seeds"],
  "rasam": ["Tomato","Tamarind","Rasam powder","Garlic","Curry leaves","Mustard seeds","Coriander leaves"],
  "idli": ["Idli rice","Urad dal","Fenugreek seeds","Salt"],
  "dosa": ["Dosa rice","Urad dal","Fenugreek seeds","Salt","Oil"],
  "upma": ["Rava (semolina)","Onion","Green chilli","Mustard seeds","Curry leaves","Peanuts","Ghee"],
  "poha": ["Poha (flattened rice)","Onion","Green chilli","Mustard seeds","Curry leaves","Peanuts","Turmeric","Lemon"],
  "biryani": ["Basmati rice","Chicken or vegetables","Onion","Yogurt","Ginger-garlic paste","Biryani masala","Mint leaves","Fried onions"],
  "pulao": ["Basmati rice","Mixed vegetables","Whole spices","Ghee","Onion"],
  "dal makhani": ["Whole urad dal","Rajma","Butter","Cream","Tomato puree","Ginger-garlic paste"],
  "chole": ["Chickpeas (channa)","Onion","Tomato","Chole masala","Ginger-garlic paste","Amchur","Bay leaf"],
  "aloo paratha": ["Potato","Atta (wheat flour)","Green chilli","Coriander leaves","Ghee","Ajwain"],
  "khichdi": ["Rice","Moong dal","Turmeric","Ghee","Cumin seeds","Vegetables (optional)"],
  "avial": ["Mixed vegetables","Coconut","Yogurt/curd","Curry leaves","Coconut oil","Green chilli"],
  "fish curry": ["Fish","Coconut","Kokum or tamarind","Ginger-garlic paste","Curry leaves","Turmeric","Red chilli powder"],
  "chicken curry": ["Chicken","Onion","Tomato","Ginger-garlic paste","Garam masala","Coriander leaves"],
  "moong dal": ["Moong dal","Onion","Tomato","Cumin seeds","Turmeric","Ghee"],
  "pongal": ["Rice","Moong dal","Pepper","Cumin seeds","Ghee","Cashews","Ginger"],
  "bisibelebath": ["Rice","Toor dal","Mixed vegetables","Bisibelebath powder","Tamarind","Ghee"],
  "kadhi": ["Besan (gram flour)","Yogurt/curd","Onion","Green chilli","Curry leaves","Mustard seeds"],
};

// Returns the matching ingredient-list key for a dish name, or null if no curated list exists
