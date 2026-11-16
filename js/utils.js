// Vaara — utils.js
function getSnackPool(){
  const cuisines=profile.cuisine&&profile.cuisine.length?profile.cuisine:["tamil"];
  let pool=[...SNACKS_NEUTRAL];
  if(cuisines.includes("north-indian")||cuisines.includes("gujarati")) pool=pool.concat(SNACKS_NORTH);
  if(cuisines.some(c=>["kerala","tamil","karnataka","andhra"].includes(c))) pool=pool.concat(SNACKS_SOUTH);
  if(cuisines.includes("continental")) pool=pool.concat(SNACKS_EXPERIMENTAL);
  // Allergy/avoid-list safety: this pool was never being filtered before, meaning
  // someone who listed "nuts" as an allergy could still be served Peanuts or
  // Roasted Peanuts as a snack. Apply the same filter used everywhere else.
  const avoidList = profile.avoid||[];
  const filtered = pool.filter(s=>isEligible(s));
  // Never fall back to the unfiltered pool -- that would show a blocked/
  // allergen snack. If every snack got excluded, fall back to a plain,
  // widely allergen-free option instead.
  if(filtered.length>0) return filtered;
  const genericSafe = ["Fresh Fruit","Buttermilk/Chaas"].filter(s=>isEligible(s));
  return genericSafe.length>0?genericSafe:[];
}
const SNACKS=SNACKS_NEUTRAL;

// SHOPPING QUANTITIES
// Base quantities for 4 people
const QTY_BASE={
  "tomato":[6,"pcs"],"onion":[6,"pcs"],"curry leaves":[2,"sprigs"],"coriander":[1,"bunch"],
  "carrot":[4,"pcs"],"beetroot":[3,"pcs"],"beans":[250,"g"],"cauliflower":[1,"head"],
  "cabbage":[1,"small"],"brinjal":[3,"pcs"],"capsicum":[2,"pcs"],"peas":[200,"g"],
  "methi":[1,"bunch"],"drumstick":[4,"pcs"],"lauki":[1,"medium"],"ash gourd":[500,"g"],
  "chow chow":[2,"pcs"],"ladies finger":[200,"g"],"raw banana":[3,"pcs"],"yam":[250,"g"],
  "pumpkin":[500,"g"],"eggs":[12,"pcs"],"milk":[1,"L"],"paneer":[250,"g"],
  "rice":[1000,"g"],"atta":[1000,"g"],"urad dal":[250,"g"],"moong dal":[250,"g"],
  "channa":[250,"g"],"rajma":[250,"g"],"soya chunks":[200,"g"],"oil":[500,"ml"],
  "curd":[500,"g"],"bread":[1,"loaf"],"nuts":[100,"g"],
  "banana":[6,"pcs"],"apple":[4,"pcs"],"mango":[4,"pcs"],"pomegranate":[2,"pcs"],
  "guava":[4,"pcs"],"watermelon":[500,"g"],"papaya":[1,"small"],"pear":[4,"pcs"],
  "ginger":[100,"g"],"garlic":[100,"g"],"green chilies":[100,"g"],"mustard seeds":[100,"g"],
  "cumin seeds":[100,"g"],"turmeric powder":[100,"g"],"red chili powder":[100,"g"],"hing":[50,"g"],
  // Real bug found 2026-09-29 (live audit, item 7): these are all real,
  // reachable shopping-list items (seasonal vegetables, fruits, staples and
  // proteins that show up via SEASONAL/FRUITS/PROTEIN_SHOP_NAME) that had no
  // entry here at all, so getQty() silently returned "" for them -- no
  // quantity shown, no error, nothing to notice unless you went looking.
  "bitter gourd":[250,"g"],"colocasia":[250,"g"],"ivy gourd":[200,"g"],"radish":[3,"pcs"],
  "raw mango":[2,"pcs"],"ridge gourd":[2,"pcs"],"snake gourd":[1,"medium"],"spinach":[1,"bunch"],
  "sweet potato":[3,"pcs"],"tinda":[250,"g"],
  "jackfruit":[500,"g"],"lychee":[250,"g"],"orange":[4,"pcs"],"sapota":[4,"pcs"],
  "salt":[200,"g"],"oats":[250,"g"],"idli rice":[500,"g"],
  "peanuts":[150,"g"],"besan":[200,"g"],"mushroom":[200,"g"],"mixed dal":[250,"g"],"toor dal":[250,"g"],
  "cheese":[200,"g"],"chicken":[500,"g"],"fish":[500,"g"],"tofu":[200,"g"],"ragi":[500,"g"],
  // 2026-10-07 audit: protein top-up shopping names that still had no quantity.
  "almonds/peanuts":[100,"g"],"edamame":[200,"g"],"hummus":[200,"g"],"sattu":[250,"g"],
  "sprouts":[200,"g"],"vegan protein powder":[500,"g"],"whey protein":[500,"g"],
};

function getQty(item) {
  const servings = profile.servings || 4;
  const base = QTY_BASE[item];
  if (!base) return "";
  const [amt, unit] = base;
  const scaled = Math.ceil((amt * servings) / 4);
  // Format nicely
  if (unit === "g") return scaled >= 1000 ? (scaled/1000).toFixed(1)+"kg" : scaled+"g";
  if (unit === "ml") return scaled >= 1000 ? (scaled/1000).toFixed(1)+"L" : scaled+"ml";
  if (unit === "pcs") return scaled+" pcs";
  if (unit === "L") return (Math.ceil((amt * servings / 4) * 10)/10)+"L";
  return scaled+" "+unit;
}

// LEFTOVERS DB
const LEFTOVERS=[
  {i:"rice",d:"Egg Fried Rice",m:"Heat oil. Scramble 2–3 eggs. Add cold rice, soy sauce, spring onion. 8 minutes.",p:"eggs",pg:12},
  {i:"rice",d:"Curd Rice",m:"Mix rice with curd and salt. Temper with mustard, curry leaves, dried chilli. Pour over. Eat immediately.",p:"curd",pg:5},
  {i:"rice",d:"Lemon Rice",m:"Temper mustard, peanuts, curry leaves, turmeric, green chilli. Add cold rice, squeeze lemon. 5 minutes.",p:"peanuts",pg:7},
  {i:"rice",d:"Tomato Rice",m:"Sauté onion, tomato, spices until thick. Mix in cold rice, add coriander. 10 minutes.",p:"",pg:2},
  {i:"dal",d:"Dal Soup",m:"Thin leftover dal with water, add ginger, lemon, coriander. Serve warm as soup or rasam-style.",p:"dal",pg:10},
  {i:"dal",d:"Dal Paratha",m:"Mix leftover dal into atta dough with spices. Roll thin, cook on tawa with ghee. High protein flatbread.",p:"dal",pg:12},
  {i:"chapati",d:"Chapati Egg Roll",m:"Scramble 2–3 eggs with onion, chilli. Spread on chapati, roll tight. Quick protein meal.",p:"eggs",pg:14},
  {i:"chapati",d:"Chapati Upma",m:"Tear chapati into pieces. Sauté with onion, tomato, green chilli, spices. 10-minute meal.",p:"",pg:4},
  {i:"paneer",d:"Paneer Bhurji",m:"Crumble paneer into sautéed onion-tomato-capsicum with spices. 7 minutes. Eat with bread or roti.",p:"paneer",pg:15},
  {i:"paneer",d:"Paneer Sandwich",m:"Mash paneer with chilli, coriander, chaat masala. Use as sandwich filling. Toast for texture.",p:"paneer",pg:15},
  {i:"egg",d:"Egg Drop Rasam",m:"Make thin rasam. Crack 2–3 eggs into simmering rasam, cover 3 minutes. Serve with rice.",p:"eggs",pg:14},
  {i:"egg",d:"Masala Omelette",m:"Beat 3 eggs with onion, tomato, chilli, coriander. Cook on medium. 5 minutes flat.",p:"eggs",pg:18},
  {i:"egg",d:"Egg Curry (quick)",m:"Hard boil 4 eggs. Make a quick onion-tomato-spice gravy. Halve eggs, add to gravy. 15 minutes.",p:"eggs",pg:24},
  {i:"potato",d:"Aloo Sabzi",m:"Boil potatoes, temper with cumin, add turmeric, coriander, amchur. 12 minutes.",p:"",pg:3},
  {i:"potato",d:"Potato Sandwich",m:"Mash boiled potato with green chutney, chilli, salt. Use as toast sandwich filling.",p:"",pg:4},
  {i:"potato",d:"Aloo Paratha",m:"Mash spiced boiled potato, stuff into atta dough, roll flat. Cook on tawa with ghee. Serve with curd.",p:"curd",pg:7},
  {i:"chow chow",d:"Chow Chow Kootu",m:"Pressure cook chow chow. Mix with coconut-moong dal paste. Temper with curry leaves and mustard.",p:"moong",pg:9},
  {i:"lauki",d:"Lauki Paratha",m:"Grate lauki, squeeze water out, mix into atta with ajwain and salt. Roll flat, cook on tawa.",p:"",pg:5},
  {i:"lauki",d:"Lauki Moong Dal",m:"Pressure cook lauki cubes with moong dal and turmeric. Temper with cumin and hing. Light dinner.",p:"moong",pg:11},
  {i:"brinjal",d:"Brinjal Podi Kari",m:"Slice brinjal, coat with sambar powder, salt, oil. Pan fry until crisp. 12 minutes.",p:"",pg:2},
  {i:"brinjal",d:"Smoky Brinjal Chutney",m:"Roast brinjal on flame, peel, mash with garlic, chilli, salt, oil. Smoky accompaniment.",p:"",pg:2},
  {i:"cauliflower",d:"Gobi Paratha",m:"Grate cauliflower, mix with spices and chilli, stuff into atta dough. Roll and cook on tawa.",p:"",pg:5},
  {i:"spinach",d:"Palak Dal",m:"Wilt spinach into cooked moong dal. Temper with garlic and cumin. High protein green dinner.",p:"moong",pg:13},
  {i:"curd",d:"Mor Kuzhambu",m:"Whisk curd with coconut, turmeric, cumin paste. Temper with mustard and curry leaves.",p:"curd",pg:5},
  {i:"curd",d:"Kadhi",m:"Whisk curd with besan, thin with water, simmer until thick. Temper with cumin and dried chilli.",p:"besan",pg:8},
  {i:"tomato",d:"Tomato Rasam",m:"Pressure cook tomatoes with tamarind and spices. Thin, temper with mustard and pepper. 15 minutes.",p:"",pg:2},
  {i:"soya",d:"Soya Pulao",m:"Rehydrate soya chunks. Cook with rice, whole spices, onion. One-pot protein meal.",p:"soya",pg:18},
  {i:"beans",d:"Beans Poriyal",m:"Chop beans fine, sauté with mustard, curry leaves, coconut. Quick dry sabzi.",p:"",pg:4},
  {i:"raw banana",d:"Vazhakkai Poriyal",m:"Pressure cook sliced raw banana. Temper with mustard, curry leaves, coconut. Classic side.",p:"",pg:2},
];

// COOK TRANSLATIONS
// Real bug found 2026-09-29 (live audit): every dish in the cook message
// got a YouTube search link appended unconditionally, including the
// literal "Out / Flexible" placeholder used when a meal is skipped for
// the day -- producing a nonsensical search link (e.g. "... out flexible
// recipe"). This returns "" for that placeholder (and for any missing
// dish) so all 4 language builders below skip the video line for it,
// without needing the same check repeated 12 times.
function cookVideoLine(dishName){
  if(!dishName || dishName==="Out / Flexible") return "";
  return `  🎥 ${getVideoUrl(dishName,'default')}\n`;
}
const COOK_TRANSLATIONS={
  english:(name,days)=>{
    let msg=`Hi! Here's this week's meal plan.\n\n`;
    days.forEach((d,i)=>{
      msg+=`*${['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][i]}*\n`;
      if(d.bfastName){ msg+=`  Breakfast: ${d.bfastName}\n`; const h=getDishHint(d.bfastName, "english"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.bfastName); }
      if(d.lunch){ msg+=`  Lunch: ${d.lunch}\n`; const h=getDishHint(d.lunch, "english"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.lunch); }
      if(d.dinner){ msg+=`  Dinner: ${d.dinner}\n`; const h=getDishHint(d.dinner, "english"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.dinner); }
      msg+=`\n`;
    });
    msg+=`Thank you 🙏`;
    return msg;
  },
  hindi:(name,days)=>{
    let msg=`नमस्ते! इस हफ्ते का खाना:\n\n`;
    const dayNames=['सोमवार','मंगलवार','बुधवार','गुरुवार','शुक्रवार','शनिवार','रविवार'];
    days.forEach((d,i)=>{
      msg+=`*${dayNames[i]}*\n`;
      if(d.bfastName){ msg+=`  सुबह: ${d.bfastName}\n`; const h=getDishHint(d.bfastName, "hindi"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.bfastName); }
      if(d.lunch){ msg+=`  दोपहर: ${d.lunch}\n`; const h=getDishHint(d.lunch, "hindi"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.lunch); }
      if(d.dinner){ msg+=`  रात: ${d.dinner}\n`; const h=getDishHint(d.dinner, "hindi"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.dinner); }
      msg+=`\n`;
    });
    msg+=`धन्यवाद 🙏`;
    return msg;
  },
  kannada:(name,days)=>{
    let msg=`ನಮಸ್ಕಾರ! ಈ ವಾರದ ಊಟದ ಯೋಜನೆ:\n\n`;
    const dayNames=['ಸೋಮವಾರ','ಮಂಗಳವಾರ','ಬುಧವಾರ','ಗುರುವಾರ','ಶುಕ್ರವಾರ','ಶನಿವಾರ','ಭಾನುವಾರ'];
    days.forEach((d,i)=>{
      msg+=`*${dayNames[i]}*\n`;
      if(d.bfastName){ msg+=`  ಬೆಳಿಗ್ಗೆ: ${d.bfastName}\n`; const h=getDishHint(d.bfastName, "kannada"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.bfastName); }
      if(d.lunch){ msg+=`  ಮಧ್ಯಾಹ್ನ: ${d.lunch}\n`; const h=getDishHint(d.lunch, "kannada"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.lunch); }
      if(d.dinner){ msg+=`  ರಾತ್ರಿ: ${d.dinner}\n`; const h=getDishHint(d.dinner, "kannada"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.dinner); }
      msg+=`\n`;
    });
    msg+=`ಧನ್ಯವಾದ 🙏`;
    return msg;
  },
  tamil:(name,days)=>{
    let msg=`வணக்கம்! இந்த வாரத்தின் சாப்பாடு திட்டம்:\n\n`;
    const dayNames=['திங்கள்','செவ்வாய்','புதன்','வியாழன்','வெள்ளி','சனி','ஞாயிறு'];
    days.forEach((d,i)=>{
      msg+=`*${dayNames[i]}*\n`;
      if(d.bfastName){ msg+=`  காலை: ${d.bfastName}\n`; const h=getDishHint(d.bfastName, "tamil"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.bfastName); }
      if(d.lunch){ msg+=`  மதியம்: ${d.lunch}\n`; const h=getDishHint(d.lunch, "tamil"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.lunch); }
      if(d.dinner){ msg+=`  இரவு: ${d.dinner}\n`; const h=getDishHint(d.dinner, "tamil"); if(h) msg+=`  📝 ${h}\n`; msg+=cookVideoLine(d.dinner); }
      msg+=`\n`;
    });
    msg+=`நன்றி 🙏`;
    return msg;
  },
};

// Real gap found 2026-09-29 (live audit): the only cook message was the
// full 7-day plan -- fine to set up the week, but a genuinely long wall
// of text for a daily "what am I cooking today" send. This builds a
// short, single-day version in the same 4 languages, reusing the same
// greeting/closing style as COOK_TRANSLATIONS above.
const COOK_DAILY_TRANSLATIONS={
  english:(name,d,dayLabel)=>{
    let msg=`Hi! Today's menu (${dayLabel}):\n\n`;
    if(d.bfastName){ msg+=`Breakfast: ${d.bfastName}\n`; const h=getDishHint(d.bfastName,"english"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.bfastName); }
    if(d.lunch){ msg+=`Lunch: ${d.lunch}\n`; const h=getDishHint(d.lunch,"english"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.lunch); }
    if(d.dinner){ msg+=`Dinner: ${d.dinner}\n`; const h=getDishHint(d.dinner,"english"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.dinner); }
    msg+=`\nThank you 🙏`;
    return msg;
  },
  hindi:(name,d,dayLabel)=>{
    let msg=`नमस्ते! आज का खाना (${dayLabel}):\n\n`;
    if(d.bfastName){ msg+=`सुबह: ${d.bfastName}\n`; const h=getDishHint(d.bfastName,"hindi"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.bfastName); }
    if(d.lunch){ msg+=`दोपहर: ${d.lunch}\n`; const h=getDishHint(d.lunch,"hindi"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.lunch); }
    if(d.dinner){ msg+=`रात: ${d.dinner}\n`; const h=getDishHint(d.dinner,"hindi"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.dinner); }
    msg+=`\nधन्यवाद 🙏`;
    return msg;
  },
  kannada:(name,d,dayLabel)=>{
    let msg=`ನಮಸ್ಕಾರ! ಇಂದಿನ ಊಟ (${dayLabel}):\n\n`;
    if(d.bfastName){ msg+=`ಬೆಳಿಗ್ಗೆ: ${d.bfastName}\n`; const h=getDishHint(d.bfastName,"kannada"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.bfastName); }
    if(d.lunch){ msg+=`ಮಧ್ಯಾಹ್ನ: ${d.lunch}\n`; const h=getDishHint(d.lunch,"kannada"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.lunch); }
    if(d.dinner){ msg+=`ರಾತ್ರಿ: ${d.dinner}\n`; const h=getDishHint(d.dinner,"kannada"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.dinner); }
    msg+=`\nಧನ್ಯವಾದ 🙏`;
    return msg;
  },
  tamil:(name,d,dayLabel)=>{
    let msg=`வணக்கம்! இன்றைய சாப்பாடு (${dayLabel}):\n\n`;
    if(d.bfastName){ msg+=`காலை: ${d.bfastName}\n`; const h=getDishHint(d.bfastName,"tamil"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.bfastName); }
    if(d.lunch){ msg+=`மதியம்: ${d.lunch}\n`; const h=getDishHint(d.lunch,"tamil"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.lunch); }
    if(d.dinner){ msg+=`இரவு: ${d.dinner}\n`; const h=getDishHint(d.dinner,"tamil"); if(h) msg+=`📝 ${h}\n`; msg+=cookVideoLine(d.dinner); }
    msg+=`\nநன்றி 🙏`;
    return msg;
  },
};

// ═══════ SINGLE-DISH COOK MESSAGES ═══════
// Same 4 languages as COOK_TRANSLATIONS, but for sending ONE dish (e.g. from
// Scan Fridge or Surprise Me) rather than the whole week's plan.
const SINGLE_DISH_TRANSLATIONS={
  english:(dishName,videoUrl)=>{
    const h=getDishHint(dishName, "english");
    return `Hi! Please make this today:\n\n*${dishName}*\n${h?`📝 ${h}\n`:''}🎥 ${videoUrl}\n\nThank you 🙏`;
  },
  hindi:(dishName,videoUrl)=>{
    const h=getDishHint(dishName, "hindi");
    return `नमस्ते! आज यह बना दीजिए:\n\n*${dishName}*\n${h?`📝 ${h}\n`:''}🎥 ${videoUrl}\n\nधन्यवाद 🙏`;
  },
  kannada:(dishName,videoUrl)=>{
    const h=getDishHint(dishName, "kannada");
    return `ನಮಸ್ಕಾರ! ಇಂದು ಇದನ್ನು ಮಾಡಿ:\n\n*${dishName}*\n${h?`📝 ${h}\n`:''}🎥 ${videoUrl}\n\nಧನ್ಯವಾದ 🙏`;
  },
  tamil:(dishName,videoUrl)=>{
    const h=getDishHint(dishName, "tamil");
    return `வணக்கம்! இன்று இதைச் செய்யுங்கள்:\n\n*${dishName}*\n${h?`📝 ${h}\n`:''}🎥 ${videoUrl}\n\nநன்றி 🙏`;
  },
};

function sendDishToCook(dishName, btn){
  recordHouseholdSignal(dishName, "sent_to_cook");
  const videoUrl = getVideoUrl(dishName, (profile.cuisine||[])[0]);
  const fn = SINGLE_DISH_TRANSLATIONS[cookLang] || SINGLE_DISH_TRANSLATIONS.english;
  const msg = fn(dishName, videoUrl);
  navigator.clipboard.writeText(msg).then(()=>{
    if(btn){
      const original = btn.textContent;
      btn.textContent = "✓ Copied! Paste in WhatsApp";
      setTimeout(()=>{ btn.textContent = original; }, 3000);
    }
    toast("Copied — open WhatsApp and paste ✓");
  }).catch(()=>toast("Couldn't copy. Select and copy manually."));
}

// ═══════ STATE ═══════
// Fire-and-forget funnel event tracker — never blocks or errors the UI
function trackEvent(eventName, extra){
  try {
    // __skipLocationCheck lets specific callers opt out of the mismatch
    // check below without it leaking into the stored event as a stray
    // Detail-column field (see call sites for why: at those specific
    // points profile.city is still the untouched onboarding default).
    const { __skipLocationCheck, ...restExtra } = extra || {};
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const city = (profile && profile.city) || undefined;
    // "bangalore" is the pre-selected DEFAULT city chip -- someone who
    // never touches the city selector still has city="bangalore" even
    // if they're nowhere near India. Flag when the profile's city
    // suggests India but the browser's actual live timezone doesn't,
    // so stats readers don't have to manually cross-reference every row
    // by eye to spot this (found by inspecting real data: two events
    // showed city="bangalore" alongside America/Los_Angeles and
    // America/New_York timezones).
    const INDIA_CITIES = ["bangalore","chennai","mumbai","delhi","hyderabad",
      "kolkata","pune","kochi","ahmedabad","jaipur","lucknow","coimbatore"];
    const cityImpliesIndia = INDIA_CITIES.includes(city);
    const tzImpliesIndia = tz === "Asia/Kolkata" || tz === "Asia/Calcutta";
    // FIXED: preview_to_auth_gate, guest_flow_started, and the first
    // onboarding_step_seen fire before the city step has ever been shown
    // to the person -- profile.city is still the untouched "bangalore"
    // default at that exact moment, for every single guest, everywhere in
    // the world. That made this check misfire as a guaranteed false
    // positive on those three events for every non-IST visitor, which is
    // exactly what flooded "Issues real users hit" in the daily digest
    // with 6 identical "city/timezone mismatch" entries and zero real
    // signal. Those call sites now pass __skipLocationCheck; every other
    // caller (settings edit, later onboarding steps) still gets the real
    // check, since by then the city either reflects an actual saved
    // profile or a step the person has actually seen.
    const locationMismatch = !__skipLocationCheck && cityImpliesIndia && !tzImpliesIndia;

    // Excluding owner testing from stats by email (see stats.js/track.js
    // OWNER_EMAILS) only catches events where profile.email is already set
    // -- but plan_generated, and most of the funnel, can fire in the guest
    // flow before anyone has signed in with an email at all. Testing that
    // way would silently count as a real user despite the email-based
    // exclusion. This flag is independent of email: once set on a device
    // (see markThisDeviceAsOwner() below), every event from that device
    // carries it, signed in or not.
    const ownerDevice = (typeof localStorage !== "undefined" && localStorage.getItem("vaara_owner_device") === "1") || undefined;

    fetch("/.netlify/functions/track", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({
        event: eventName,
        city: city,
        locationMismatch: locationMismatch || undefined, // only sent when true, keeps normal events unchanged
        selfReportedRegion: (profile && profile.selfReportedRegion) || undefined,
        email: (profile && profile.email) || undefined,
        phone: (profile && profile.phone) || undefined,
        timezone: tz,
        timestamp: new Date().toISOString(),
        isUS: typeof isUS === 'function' ? isUS() : false,
        ownerDevice: ownerDevice,
        ...restExtra,
      }),
    }).catch(()=>{});
  } catch(e) {}
}
function isUS(){ return profile.city === "us"; }

// ═══════ DIAGNOSTIC INSTRUMENTATION ═══════
// Added because milestone events (signup, paywall_hit, reopened) show WHETHER
// someone dropped off but not WHERE or WHY. Every real user in the funnel so
// far has churned within days of signup with zero replies to direct outreach —
// this exists to find the "why" without needing anyone to answer a question.

// Best-effort label for whatever screen is visible right now, so a JS error
// or a drop-off event carries useful context instead of a bare stack trace.
function currentScreenLabel(){
  try {
    const onboarding = document.getElementById("onboarding-form");
    if(onboarding && onboarding.style.display !== "none"){
      const steps = document.querySelectorAll(".ob-step");
      let activeStep = -1;
      steps.forEach((s,i) => { if(s.classList.contains("active")) activeStep = i; });
      return activeStep >= 0 ? `onboarding_s${activeStep}` : "onboarding_unknown_step";
    }
    const authGate = document.getElementById("auth-gate");
    if(authGate && authGate.style.display !== "none") return "auth_gate";
    const activeTab = document.querySelector(".tab.on");
    if(activeTab) return "tab_" + (activeTab.dataset.tab || activeTab.textContent.trim().toLowerCase());
    return "unknown";
  } catch(e) { return "unknown_error_reading_screen"; }
}

// Global error catcher — fires once per distinct error message so a loop
// doesn't spam the log, and never throws itself (a broken error handler is
// worse than no error handler).
const _seenErrors = new Set();
window.onerror = function(message, source, lineno, colno, error){
  try {
    const key = message + "|" + lineno;
    if(_seenErrors.has(key)) return false;
    _seenErrors.add(key);
    trackEvent("js_error", {
      message: String(message).slice(0, 300),
      source: source ? String(source).split("/").pop() : undefined,
      lineno, colno,
      stack: error && error.stack ? String(error.stack).slice(0, 500) : undefined,
      screen: currentScreenLabel(),
    });
  } catch(e) { /* never let the error handler itself throw */ }
  return false; // false = let the browser also log it normally to console
};
window.addEventListener("unhandledrejection", function(event){
  try {
    trackEvent("js_error", {
      message: "Unhandled promise rejection: " + String(event.reason && event.reason.message || event.reason).slice(0, 300),
      screen: currentScreenLabel(),
    });
  } catch(e) {}
});

// ═══════ PUSH NOTIFICATIONS ═══════
// Registers the service worker on every load (cheap, idempotent) but never
// asks for notification permission until the person taps something asking
// for it — see requestPushPermission(), wired to a "Remind me" button rather
// than firing on page load. Browsers that lack Push API support (older
// iOS Safari versions) get a no-op, not an error.
const VAPID_PUBLIC_KEY = "BNDW0qDYbHMkniXZKKQVZhAaENkhXZ0pOBNwgyFgOMWBaRPaxAxQM9TCnOwli2HGWKB3hlSSaaLPEks9TCqC11Q";

function urlBase64ToUint8Array(base64String){
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(err => {
      // A browser or private mode that blocks service workers (SecurityError /
      // NotSupportedError) is not a bug in the app, so don't log it as one and
      // alarm the daily report. Record the error's name on real failures so the
      // report says what actually went wrong instead of us guessing.
      var name = (err && err.name) || "";
      if (name === "SecurityError" || name === "NotSupportedError") return;
      trackEvent("js_error", { message: "SW registration failed (" + (name || "Error") + "): " + String(err && err.message || err).slice(0,250), screen: currentScreenLabel() });
    });
  });
}

// Call this from a real button tap (never automatically) — browsers block
// or silently ignore permission prompts that aren't tied to a user gesture,
// and even where they don't, asking on load is the fastest way to get
// permanently denied and never get another chance to ask.
async function requestPushPermission(){
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    toast("Notifications aren't supported on this browser.");
    return;
  }
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      trackEvent("push_permission_denied");
      return;
    }
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });
    await fetch("/.netlify/functions/push-subscribe", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ subscription, email: (profile && profile.email) || null }),
    });
    trackEvent("push_subscribed");
    toast("Notifications on — we'll nudge you when it's time to plan ✓");
  } catch(err) {
    trackEvent("js_error", { message: "Push subscribe failed: " + String(err && err.message || err).slice(0,300), screen: currentScreenLabel() });
    toast("Couldn't turn on notifications. Try again?");
  }
}

// Update the onboarding trial banner's price line to match India vs outside-India pricing
function updateTrialBannerPricing(outsideIndia){
  const banner=document.getElementById("ob-trial-banner");
  if(!banner) return;
  const priceLine=banner.querySelectorAll("div")[1];
  if(!priceLine) return;
  const alreadyEnded = priceLine.textContent.indexOf("has ended")!==-1 || priceLine.textContent.indexOf("keep planning")!==-1;
  if(outsideIndia){
    priceLine.textContent = alreadyEnded
      ? "Subscribe from $5/month to keep planning. Your last plan is still saved."
      : "No card needed to start. Plans from $5/month after your trial.";
  } else {
    priceLine.textContent = alreadyEnded
      ? "Subscribe from ₹49/week to keep planning. Your last plan is still saved."
      : "No card needed to start. Plans from ₹49/week after your trial.";
  }
}

// Show the right pricing cards (₹ vs $) on the Subscribe tab based on the user's country
function renderSubscribePricing(){
  const india=document.getElementById("subscribe-india-cards");
  const us=document.getElementById("subscribe-us-cards");
  const usNote=document.getElementById("subscribe-us-note");
  if(!india||!us) return;
  if(isUS()){
    india.style.display="none";
    us.style.display="grid";
    if(usNote) usNote.style.display="block";
  } else {
    india.style.display="grid";
    us.style.display="none";
    if(usNote) usNote.style.display="none";
  }
}
function usName(indiaName){
  const map = {
    "ladies finger":"okra","bhindi":"okra","brinjal":"eggplant",
    "capsicum":"bell pepper","coriander":"cilantro","bottle gourd":"lauki (bottle gourd)",
    "drumstick":"moringa","raw banana":"green banana","bitter gourd":"bitter melon",
    "tondli":"ivy gourd","snake gourd":"snake gourd","ash gourd":"ash gourd",
    "ivy gourd":"ivy gourd"
  };
  if(!isUS()) return indiaName;
  const lower = indiaName.toLowerCase();
  for(const k in map){ if(lower.includes(k)) return indiaName.replace(new RegExp(k,"gi"), map[k]); }
  return indiaName;
}
let profile={name:"Friend",city:"bangalore",diet:"eggetarian",cuisine:["south-indian"],heaviness:"medium",dinnerCarb:"either",staple:"both",leftoverAware:"off",pantryStockup:"no",batterPrep:"no",soloQuickMode:"no",meals:["breakfast","lunch","dinner"],proteinTarget:null,eggStyle:"any",eggCount:"3",customBfast:[],customLunch:[],customDinner:[],avoid:[]};
let obState={city:"bangalore",diet:"",cuisine:[],heaviness:"medium",dinnerCarb:"either",staple:"both",leftoverAware:"off",pantryStockup:"no",batterPrep:"no",soloQuickMode:"no",meals:["breakfast","lunch","dinner"],eggStyle:"any",eggCount:"3",health:[],servings:4,proteinSupplements:"no"};

// Tracks whether the onboarding form is being walked through as a genuine
// first-time signup (minimal flow — see continueFromStep0()) or as an
// existing user revisiting via editSettings() (full multi-step refinement
// flow, unchanged). Set true in editSettings(), false for any fresh signup.
let isEditingSettings = false;

// Real fix for a bug found while shrinking onboarding: the old fallback when
// cuisine was left blank was ["south-indian"] — but nothing in the actual
// meal-pool lookups (getSnackPool, etc.) checks for "south-indian" as a key;
// they check "kerala"/"tamil"/"karnataka"/"andhra"/"north-indian" etc.
// individually. So anyone who skipped cuisine silently got degraded, generic
// meal pools. Since fresh onboarding now skips cuisine selection entirely by
// design, this bug would otherwise fire for every single new signup instead
// of just the rare person who left it blank before — so it needs a real fix,
// not just carrying the old default forward.
function inferCuisineFromCity(city){
  const map={
    bangalore:["karnataka"], mysore:["karnataka"],
    chennai:["tamil"], coimbatore:["tamil"],
    kochi:["kerala"],
    mumbai:["maharashtrian"], pune:["maharashtrian"],
    delhi:["north-indian"], jaipur:["north-indian"], lucknow:["north-indian"],
    kolkata:["bengali"],
    ahmedabad:["gujarati"],
    hyderabad:["andhra"],
  };
  return map[(city||"").toLowerCase()] || ["tamil"]; // "tamil" matches the existing safe-default pattern already used throughout the pool logic (getSnackPool etc.), not a new invented fallback
}
let startDate=getNextMonday();
let plan=[];
let editingCell=null;
let copyingCell=null;
let changingCell=null; // the "Change this" box: {d, f, text, option, why, shown[], busy, msg}
let weekNote="";
let shopChecked={};
// V04 (7 Oct 2026 audit): ticks used to live only in memory, so any reload
// wiped them. Now stored per week and per item (key = the week's start date),
// so a ticked item stays ticked for that week and never leaks into another.
// Only the last 6 weeks are kept.
function shopWeekKey(){
  const d=startDate||new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function loadShopChecked(){
  try{
    const all=JSON.parse(localStorage.getItem("vaara_shop_checked")||"{}");
    return (all&&all[shopWeekKey()])||{};
  }catch(e){ return {}; }
}
function saveShopChecked(){
  try{
    const all=JSON.parse(localStorage.getItem("vaara_shop_checked")||"{}")||{};
    const key=shopWeekKey();
    const live={}; Object.keys(shopChecked).forEach(k=>{ if(shopChecked[k]) live[k]=true; });
    if(Object.keys(live).length) all[key]=live; else delete all[key];
    const keep=Object.keys(all).sort().slice(-6);
    const trimmed={}; keep.forEach(k=>{ trimmed[k]=all[k]; });
    localStorage.setItem("vaara_shop_checked",JSON.stringify(trimmed));
  }catch(e){}
}
let cookLang="english";
let cookMsgSendable=false; // false while the Send to Cook box shows a notice instead of a real message
let cookFormat="week"; // "week" (default, unchanged) or "today" -- see selCookFormat()



// ═══════ ACCOUNT PROOF (owner key) ═══════
// The server no longer trusts an email just because a request names it. When someone signs in with Google the server
// hands back an "owner key"; this device keeps it (one per email) and sends it with every save, restore-link and
// household-link request, so the server knows it is really them. See netlify/functions/_auth.js.
let lastGoogleIdToken = ""; // set at Google sign-in; lets the very first save of a brand-new account claim it
function ownerKeyFor(email){
  try { return localStorage.getItem("vaara_ok_" + String(email || "").trim().toLowerCase()) || ""; } catch(e){ return ""; }
}
function rememberOwnerKey(email, key){
  if(!key || !email) return;
  try { localStorage.setItem("vaara_ok_" + String(email).trim().toLowerCase(), key); } catch(e){}
}
function authHeaders(email, extra){
  const h = Object.assign({}, extra || {});
  const k = ownerKeyFor(email);
  if(k) h["x-vaara-key"] = k;
  return h;
}
// Saves the profile to the server and keeps any owner key it hands back. Resolves to the fetch Response.
async function saveProfileToServer(email, prof){
  const body = { email: email, profile: prof };
  if(lastGoogleIdToken) body.idToken = lastGoogleIdToken; // an hour-old token just counts as no proof; the key covers it
  const r = await fetch("/.netlify/functions/profile", {
    method: "POST",
    headers: authHeaders(email, {"Content-Type": "application/json"}),
    body: JSON.stringify(body),
  });
  try { const d = await r.clone().json(); rememberOwnerKey(email, d && d.ownerKey); } catch(e){}
  return r;
}
