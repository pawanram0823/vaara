// Vaara — never-list.js
function getNeverList(){
  try { return JSON.parse(localStorage.getItem("vaara_never")||"[]"); } catch(e){ return []; }
}
function addToNeverList(dish){
  const list = getNeverList();
  const clean = dish.toLowerCase().trim();
  if(!list.includes(clean)){
    list.push(clean);
    try { localStorage.setItem("vaara_never", JSON.stringify(list)); } catch(e){}
  }
}
function isNeverDish(dishName){
  const list = getNeverList();
  const d = dishName.toLowerCase();
  return list.some(n => d.includes(n) || n.includes(d.split("+")[0].trim()));
}
function neverSuggest(dishName, dayIdx){
  const realName = dishName.replace(/_/g," ");
  if(!confirm("Never suggest \""+realName+"\" again?")) return;
  addToNeverList(realName);
  // Also add to profile.avoid so it's filtered from all future pools
  if(!profile.avoid) profile.avoid = [];
  const mainDish = realName.split("+")[0].trim();
  if(!profile.avoid.includes(mainDish)) profile.avoid.push(mainDish);
  try { localStorage.setItem("vaara_profile", JSON.stringify(profile)); } catch(e){}
  // Regen just that day
  if(dayIdx !== undefined) regenDay(dayIdx);
  toast("Got it — won't suggest this again ✓");
}

// ═══════ VEGGIE SIDE DISH SUGGESTIONS ═══════
// Built from Vidya's actual vegetable list: beans, snake gourd, bitter gourd,
// potato, tondli, onion, small onion, bhindi, pumpkin, cabbage, cauliflower, capsicum
const VEGGIE_SIDES = {
  beans: [
    {dish:"Beans Poriyal", pairs:["sambar rice","rasam rice","dal rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
    {dish:"Beans Kootu", pairs:["rasam rice","curd rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
    {dish:"Beans Sabzi + Roti", pairs:["dal","kadhi"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
  ],
  "snake gourd": [
    {dish:"Snake Gourd Kootu", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
    {dish:"Pudalangai Poriyal", pairs:["sambar rice","dal rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
  ],
  "bitter gourd": [
    {dish:"Pavakkai Poriyal", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:20},
    {dish:"Karela Sabzi", pairs:["dal","roti"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:20},
  ],
  potato: [
    {dish:"Aloo Sabzi", pairs:["dal","roti","sambar rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:15},
    {dish:"Potato Fry", pairs:["sambar rice","rasam rice","curd rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:15},
    {dish:"Aloo Gobi", pairs:["roti","dal"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:25},
  ],
  tondli: [
    {dish:"Tondli Sabzi", pairs:["dal rice","roti"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
    {dish:"Tindora Fry", pairs:["sambar rice","dal rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
  ],
  bhindi: [
    {dish:"Bhindi Fry", pairs:["dal","roti","sambar rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
    {dish:"Bhindi Masala", pairs:["roti","paratha"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
    {dish:"Vendakkai Poriyal", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:15},
  ],
  pumpkin: [
    {dish:"Pumpkin Kootu", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
    {dish:"Kaddu Sabzi", pairs:["roti","dal"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:20},
    {dish:"Mathanga Erissery", pairs:["rice","papad"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:25},
  ],
  cabbage: [
    {dish:"Cabbage Poriyal", pairs:["sambar rice","rasam rice","curd rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
    {dish:"Cabbage Thoran", pairs:["rice","kanji"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:15},
    {dish:"Cabbage Sabzi", pairs:["roti","dal"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:15},
  ],
  cauliflower: [
    {dish:"Aloo Gobi", pairs:["roti","dal"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:25},
    {dish:"Cauliflower Poriyal", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
    {dish:"Gobi Masala", pairs:["roti","paratha"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
  ],
  capsicum: [
    {dish:"Capsicum Sabzi", pairs:["roti","dal"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
    {dish:"Capsicum Rice", pairs:["raita","papad"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
    {dish:"Stuffed Capsicum", pairs:["roti","dal"], diet:["vegetarian","eggetarian","non-veg"], time:30},
  ],
  brinjal: [
    {dish:"Baingan Bharta", pairs:["roti","dal"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:25},
    {dish:"Brinjal Curry", pairs:["rice","sambar rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
    {dish:"Vangi Fry", pairs:["curd rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
  ],
  "ridge gourd": [
    {dish:"Ridge Gourd Poriyal", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
    {dish:"Beerakaya Curry", pairs:["dal","roti"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:20},
  ],
  drumstick: [
    {dish:"Drumstick Sambar", pairs:["rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:25},
    {dish:"Murungakkai Poriyal", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:20},
  ],
  spinach: [
    {dish:"Palak Sabzi", pairs:["roti","dal"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
    {dish:"Spinach Poriyal", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
    {dish:"Palak Dal", pairs:["rice","roti"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:20},
  ],
  yam: [
    {dish:"Suran Sabzi", pairs:["roti","dal"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:25},
    {dish:"Chena Mezhukkupuratti", pairs:["rice","sambar rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
  ],
  "cluster beans": [
    {dish:"Gawar Sabzi", pairs:["roti","dal"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:20},
    {dish:"Kothavarangai Poriyal", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:15},
  ],
  "ash gourd": [
    {dish:"Ash Gourd Kootu", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:20},
    {dish:"Boodu Kumbalakayi Palya", pairs:["rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","jain","non-veg"], time:20},
  ],
  "raw banana": [
    {dish:"Vazhakkai Poriyal", pairs:["sambar rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:20},
    {dish:"Raw Banana Fry", pairs:["curd rice","rasam rice"], diet:["vegetarian","eggetarian","vegan","non-veg"], time:15},
  ],
};

function getVeggieSides(vegName, mainDish){
  const diet = profile.diet || "eggetarian";
  const veg = vegName.toLowerCase().trim();
  let key = Object.keys(VEGGIE_SIDES).find(k => veg.includes(k) || k.includes(veg));
  if(!key) return [];
  return VEGGIE_SIDES[key]
    .filter(s => s.diet.includes(diet))
    .slice(0, 2);
}

function showVeggieSides(){
  const modal = document.createElement("div");
  modal.id = "veggie-modal";
  modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:flex-end;justify-content:center;padding:0";
  const vegs = Object.keys(VEGGIE_SIDES);
  const diet = profile.diet || "eggetarian";
  let html = `<div style="background:var(--white);border-radius:20px 20px 0 0;padding:20px;width:100%;max-width:600px;max-height:80vh;overflow-y:auto">
    <div style="font-size:16px;font-weight:800;margin-bottom:4px">🥦 What veggie side today?</div>
    <div style="font-size:12px;color:var(--ink-soft);margin-bottom:16px">Pick a vegetable and Vaara suggests a quick side dish that pairs with your meals.</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:16px">`;
  vegs.forEach(veg => {
    const sides = VEGGIE_SIDES[veg].filter(s => s.diet.includes(diet));
    if(!sides.length) return;
    html += `<button onclick="pickVeggieSide('${veg}')" style="padding:10px;background:var(--white);border:1.5px solid var(--border);border-radius:10px;font-size:13px;font-weight:600;cursor:pointer;text-align:left;text-transform:capitalize">${veg}</button>`;
  });
  html += `</div>
    <button onclick="document.getElementById('veggie-modal').remove()" style="width:100%;padding:12px;background:var(--white);border:1px solid var(--border);border-radius:10px;font-size:13px;cursor:pointer">Cancel</button>
  </div>`;
  modal.innerHTML = html;
  modal.addEventListener("click", e => { if(e.target===modal) modal.remove(); });
  document.body.appendChild(modal);
}

function pickVeggieSide(veg){
  document.getElementById("veggie-modal")?.remove();
  const diet = profile.diet || "eggetarian";
  const sides = (VEGGIE_SIDES[veg]||[]).filter(s => s.diet.includes(diet));
  if(!sides.length){ toast("No suggestions for that veg with your diet."); return; }
  const side = sides[Math.floor(Math.random()*sides.length)];
  const modal2 = document.createElement("div");
  modal2.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:flex-end;justify-content:center;padding:0";
  modal2.innerHTML = `<div style="background:var(--white);border-radius:20px 20px 0 0;padding:24px;width:100%;max-width:600px">
    <div style="font-size:10px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">${veg.toUpperCase()} SUGGESTION</div>
    <div style="font-size:18px;font-weight:800;margin-bottom:4px">${side.dish}</div>
    <div style="font-size:12px;color:var(--ink-soft);margin-bottom:12px">⏱ ~${side.time} mins · Pairs well with: ${side.pairs.join(", ")}</div>
    <div style="display:flex;gap:8px">
      <button onclick="openVideo('${side.dish}','default');this.closest('[style*=fixed]').remove()" style="flex:1;padding:10px;background:var(--mustard,#D9A404);color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer">🎥 Need a video?</button>
      <button onclick="this.closest('[style*=fixed]').remove()" style="padding:10px 16px;background:var(--white);border:1px solid var(--border);border-radius:8px;font-size:13px;cursor:pointer">Close</button>
    </div>
  </div>`;
  modal2.addEventListener("click", e => { if(e.target===modal2) modal2.remove(); });
  document.body.appendChild(modal2);
}

// ═══════ SURPRISE ME — AI PROMPT + PHOTO ═══════
// Guaranteed fallback for when the AI genuinely can't produce a usable
// suggestion (bad parse, upstream error, anything) -- pulls from the same
// diet-safe curated pool getSurprisePool() already uses elsewhere, so this
// path can never fail the way the AI path can. The whole point of "what can
// I cook right now" is handling messy real input; a dead-end error message
// asking someone to retype more carefully defeats that job completely.
