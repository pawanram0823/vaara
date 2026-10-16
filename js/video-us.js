// Vaara — video-us.js
function getVideoUrl(dishName, cuisine) {
  if (!dishName) return null;
  const lower = dishName.toLowerCase();
  
  // Check curated videos first
  for (const key in CURATED_VIDEOS) {
    if (lower.includes(key)) return CURATED_VIDEOS[key];
  }
  
  // Fall back to a neutral, cuisine-aware search -- no single creator forced in
  const term = CUISINE_SEARCH_TERM[cuisine] || CUISINE_SEARCH_TERM.default;
  // Extract main dish name (before the + signs)
  const mainDish = dishName.split('+')[0].trim().toLowerCase()
    .replace(/[^a-z0-9 ]/g, '').trim();
  const query = [term, mainDish, 'recipe'].filter(Boolean).join(' ');
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

function openVideo(dishName, cuisine) {
  // Falls back to today's exact behavior (a search-results link) the instant
  // anything about the real lookup isn't ready or doesn't find a trusted
  // match -- no key configured yet, network hiccup, API quota exhausted, or
  // genuinely no good video exists for this dish. The person never sees an
  // error state; worst case they get exactly what they got before this
  // existed.
  const fallbackUrl = getVideoUrl(dishName, cuisine);
  const opened = window.open("", "_blank");
  fetch("/.netlify/functions/find-video", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({ dishName, cuisine }),
  })
    .then(r => r.json())
    .then(data => {
      const url = (data && data.found && data.videoId)
        ? `https://www.youtube.com/watch?v=${data.videoId}`
        : fallbackUrl;
      if (opened && !opened.closed) opened.location = url;
      else window.open(url, "_blank");
    })
    .catch(() => {
      if (opened && !opened.closed) opened.location = fallbackUrl;
      else window.open(fallbackUrl, "_blank");
    });
}

// ═══════ DISH DESCRIPTIONS ═══════
const DISH_DESC = {"mezhukkupuratti": "Kerala stir-fry — vegetables tossed in oil and spices until crisp", "thoran": "Kerala dry sabzi — finely chopped vegetables with coconut and mustard", "rasakalan": "Kerala sour curry made with raw banana and yam in a coconut-curd base", "vathal kuzhambu": "Tamil tamarind gravy with dried berries — tangy and spicy", "mor kuzhambu": "Tamil buttermilk curry — light, tangy, great with rice", "kootu": "Tamil thick lentil and vegetable dish — eaten mixed with rice", "poriyal": "Tamil dry sabzi — vegetables cooked with mustard, curry leaves and coconut", "manathakkali kuzhambu": "Tamil tamarind curry with dried black nightshade berries", "rasam": "Thin, peppery South Indian soup — drunk or mixed with rice", "appalam": "Thin crispy papad from South India", "chitranna": "Karnataka lemon rice — tangy, nutty, made with peanuts", "bisibelebath": "Karnataka one-pot dish of rice, lentils and vegetables in spiced tamarind sauce", "puliyogare": "Karnataka tamarind rice — tangy, spiced, often eaten cold", "avial": "Kerala mixed vegetable curry in coconut and yoghurt — mild and thick", "olan": "Kerala white pumpkin and cowpeas in coconut milk — very mild", "kaalan": "Kerala curry of raw banana or yam in a sour coconut-curd sauce", "erissery": "Kerala pumpkin and coconut curry — slightly sweet", "pulissery": "Kerala buttermilk curry with ripe mango or pineapple", "pesarattu": "Andhra crisp crepe made from whole green moong — high protein", "poha": "Flattened rice cooked with mustard, onion and peanuts", "upma": "Semolina cooked with onion, mustard and curry leaves", "khichdi": "One-pot rice and lentil comfort dish — easy to digest", "pongal": "South Indian rice and moong dal dish — usually eaten with chutney and sambar"};

// ── US ingredient substitutions ──
const US_SUBSTITUTIONS = {
  "raw banana": "Plantain (green) — available at Latin/Caribbean stores",
  "raw papaya": "Green papaya — available at Asian grocery stores",
  "drumstick": "Frozen drumstick (Moringa) — available at Indian grocery stores",
  "ash gourd": "Winter melon — available at Asian grocery stores",
  "chow chow": "Chayote — available at Latin grocery stores",
  "ivy gourd": "Frozen ivy gourd — available at Indian grocery stores",
  "tindora": "Frozen tindora — available at Indian grocery stores",
  "colocasia": "Taro root — available at Asian/Latin grocery stores",
  "yam": "Purple yam (ube) or regular yam — most grocery stores",
  "raw jackfruit": "Canned young jackfruit — available at Trader Joe's or Asian stores",
  "ladies finger": "Okra — available at most US grocery stores",
  "methi": "Fenugreek leaves — available at Indian grocery stores. Fresh or frozen.",
  "curry leaves": "Fresh curry leaves at Indian stores. No real substitute — worth the trip.",
  "kokum": "Tamarind paste as substitute — available at most grocery stores",
  "appalam": "Papad — available at Indian grocery stores or Amazon",
  "jaggery": "Dark brown sugar or coconut sugar as substitute",
  "coconut oil": "Available at Whole Foods, Trader Joe's, most US grocery stores",
  "mustard seeds": "Available in the spice aisle of most US grocery stores",
  "urad dal": "Available at Indian grocery stores (Patel Brothers, Apna Bazar)",
  "moong dal": "Available at Indian grocery stores or Amazon",
  "poha": "Flattened rice — available at Indian grocery stores",
  "sabudana": "Tapioca pearls — available at Asian grocery stores",
  "ragi": "Finger millet flour — available at Indian grocery stores",
  "hilsa": "Frozen hilsa (ilish) available at Bangladeshi/Bengali grocery stores in cities with South Asian communities. Shad or herring work as a firm-fish substitute elsewhere.",
};

// Dishes built around ingredients with no workable substitute outside India —
// unlike US_SUBSTITUTIONS entries (hard to find but sourceable with effort),
// these get excluded from the pool entirely for isUS() users rather than flagged.
const US_UNAVAILABLE_KEYWORDS = ["manathakkali","vathal","gongura","pandi curry","kaad manga","jadoh","kangshoi","eri polu","dohneiiong","khar"];
function filterUSUnavailable(pool){
  if(!isUS()) return pool;
  const filtered = pool.filter(d=>!US_UNAVAILABLE_KEYWORDS.some(k=>d.name.toLowerCase().includes(k)));
  return filtered.length>0 ? filtered : pool;
}

function getSubstitution(item) {
  if(!isUS()) return null;
  const lower = item.toLowerCase();
  for(const key in US_SUBSTITUTIONS) {
    if(lower.includes(key)) return US_SUBSTITUTIONS[key];
  }
  return null;
}

function getDishTooltip(mealText) {
  if (!mealText) return "";
  const lower = mealText.toLowerCase();
  for (const key in DISH_DESC) {
    if (lower.includes(key)) {
      return `<span class="tap tap-text" style="font-size:10px;color:var(--accent);cursor:pointer;margin-left:4px" title="${DISH_DESC[key]}" onclick="showDishInfo('${DISH_DESC[key].replace(/'/g,"\\'")}')">what's this?</span>`;
    }
  }
  return "";
}

function showDishInfo(desc) {
  toast(desc, 4000);
}

// ═══════ DISH AUTOCOMPLETE ═══════
const DISH_LOOKUP = {
  "dosa": {full:"Dosa + Vendakkai Sambar + Coconut Chutney", protein:"dal-based", g:8},
  "idli": {full:"Idli + Brinjal Sambar + Coconut Chutney", protein:"dal-based", g:8},
  "upma": {full:"Rava Upma + Peanuts + Coconut Chutney", protein:"peanuts", g:7},
  "poha": {full:"Poha + Peanuts + Lemon", protein:"peanuts", g:7},
  "paratha": {full:"Aloo Paratha + Curd + Pickle", protein:"curd", g:7},
  "omelette": {full:"Masala Omelette + Toast", protein:"eggs", g:18},
  "egg": {full:"Egg Bhurji + Toast", protein:"eggs", g:18},
  "pongal": {full:"Pongal + Coconut Chutney + Pumpkin Sambar", protein:"dal", g:10},
  "uttapam": {full:"Uttapam + Tomato Sambar + Chutney", protein:"dal-based", g:8},
  "pesarattu": {full:"Pesarattu + Ginger Chutney", protein:"moong", g:11},
  "adai": {full:"Adai + Avial + Coconut Chutney", protein:"mixed dal", g:10},
  "thepla": {full:"Methi Thepla + Curd + Pickle", protein:"curd", g:7},
  "sandwich": {full:"Vegetable Sandwich + Smoothie", protein:"milk", g:8},
  "rajma": {full:"Rajma + Steamed Rice + Onion Salad + Pickle", protein:"rajma", g:12},
  "channa": {full:"Channa Masala + Rice + Sliced Onion", protein:"channa", g:12},
  "dal": {full:"Dal Tadka + Steamed Rice + Jeera Aloo + Papad", protein:"dal", g:10},
  "sambar": {full:"Mixed Vegetable Sambar + Rice + Sweet Potato Poriyal + Papad", protein:"dal-based", g:8},
  "rasam": {full:"Pepper Rasam + Rice + Potato Fry + Appalam", protein:"dal-based", g:6},
  "paneer": {full:"Paneer Masala + 2 Roti + Salad", protein:"paneer", g:15},
  "chole": {full:"Chole + 2 Chapati + Cucumber Raita", protein:"channa", g:12},
  "moong": {full:"Moong Dal + 2 Chapati + Potato Fry", protein:"moong", g:11},
  "khichdi": {full:"Dal Khichdi + Ghee + Papad + Pickle", protein:"dal", g:10},
  "pulao": {full:"Vegetable Pulao + Dal Tadka + Raita", protein:"dal", g:10},
  "biryani": {full:"Egg Biryani + Onion Raita + Boiled Egg", protein:"eggs", g:20},
  "appam": {full:"Appam + Vegetable Stew", protein:"dal-based", g:6},
  "puttu": {full:"Puttu + Kadala Curry + Banana", protein:"channa", g:12},
  "fish": {full:"Fish Curry + Steamed Rice + Beans Thoran + Papad", protein:"fish", g:20},
  "chicken": {full:"Chicken Curry + Steamed Rice + Cluster Beans Poriyal + Papad", protein:"chicken", g:25},
  "avial": {full:"Avial + Rice + Papad + Tomato Rasam", protein:"mixed veg", g:6},
  "kootu": {full:"Chow Chow Kootu + Rice + Lemon Rasam + Papad", protein:"dal", g:9},
};

