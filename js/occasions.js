// Vaara — occasions.js
function getActiveFestival(occasionVal){
  const today = new Date().toISOString().slice(0,10);
  const active = FESTIVALS.filter(f => today >= f.start && today <= f.end);
  if(!active.length) return null;
  // Two festival windows can overlap (Onam and Janmashtami do, Aug 30–Sep 2
  // 2026) -- previously this just returned the first date match regardless
  // of which occasion was actually selected, so viewing Krishnashtami during
  // that overlap silently showed no banner at all, since Onam doesn't match
  // that occasion. Now prefers whichever active festival actually matches
  // the occasion being viewed, falling back to the first if none do (e.g.
  // no occasion selected yet).
  return active.find(f => f.occasionVal === occasionVal) || active[0];
}

function daysUntil(dateStr){
  const today = new Date(); today.setHours(0,0,0,0);
  const target = new Date(dateStr+"T00:00:00");
  return Math.round((target - today) / (1000*60*60*24));
}

function renderFestivalBanner(){
  const el = document.getElementById("festival-banner");
  if(!el) return;
  const fest = getActiveFestival(selectedOccasion);
  if(!fest || fest.occasionVal !== selectedOccasion){ el.style.display = "none"; el.innerHTML = ""; return; }
  const daysLeft = daysUntil(fest.mainDay);
  const dayLine = daysLeft > 1 ? `${daysLeft} days to go`
    : daysLeft === 1 ? "Tomorrow!"
    : daysLeft === 0 ? "Today! 🎉"
    : `Happy ${fest.name}!`;
  el.style.display = "block";
  el.innerHTML = `
    <div class="cook-card" style="padding:0;overflow:hidden;margin-bottom:14px;max-width:560px;margin-left:auto;margin-right:auto">
      ${fest.image ? `<img src="${fest.image}" alt="${fest.imageAlt || ''}" loading="lazy" style="width:100%;display:block;max-height:220px;object-fit:cover;object-position:center">` : ""}
      <div style="padding:14px 16px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px">
          <div style="font-family:var(--font-display);font-size:18px;font-weight:700">${fest.greeting}</div>
          <div style="font-size:11px;font-weight:700;color:var(--accent-dark);background:var(--accent-light);padding:3px 9px;border-radius:20px;white-space:nowrap">${dayLine}</div>
        </div>
        <details style="margin-bottom:12px">
          <summary style="cursor:pointer;font-size:12px;color:var(--ink-soft);font-weight:600">Also worth having ready ▾</summary>
          <ul style="margin:8px 0 0;padding-left:18px;font-size:12.5px;color:var(--ink-soft);line-height:1.6">
            ${fest.essentials.map(e=>`<li>${e}</li>`).join("")}
          </ul>
        </details>
        ${fest.inviteMsg ? `
        <button class="gen-btn" style="margin-bottom:8px" onclick="shareFestivalWishes('${fest.key}','invite')">🎉 Invite Someone for ${fest.name === "Onam" ? "Sadya" : fest.name}</button>
        <button style="width:100%;padding:11px;background:#fff;color:var(--ink-soft);border:1px solid var(--border);border-radius:12px;font-size:13px;font-weight:600;cursor:pointer;margin-bottom:6px" onclick="shareFestivalWishes('${fest.key}','wishes')">💬 Just Send ${fest.name} Wishes</button>
        ` : `
        <button class="gen-btn" style="margin-bottom:6px" onclick="shareFestivalWishes('${fest.key}','wishes')">💬 Send ${fest.name} Wishes</button>
        `}
        ${fest.credit ? `
        <div style="font-size:10px;color:var(--ink-faint);text-align:center">
          <a href="${fest.credit.photoUrl}" target="_blank" rel="noopener" style="color:inherit">${fest.credit.text}</a>
        </div>` : ""}
      </div>
    </div>`;
}

function shareFestivalWishes(key, type){
  const fest = FESTIVALS.find(f => f.key === key);
  if(!fest) return;
  const useInvite = type === "invite" && fest.inviteMsg;
  const msg = useInvite ? fest.inviteMsg : fest.shareMsg;
  trackEvent(useInvite ? "festival_invite_shared" : "festival_wishes_shared", { featureName: fest.name });
  window.open("https://wa.me/?text=" + encodeURIComponent(msg), "_blank");
}

// ═══════ OCCASIONS ═══════
let selectedOccasion = "";
let obState_occ = {occDiet:["vegetarian"], occCuisine:["south-indian"]};

function selOccasion(el) {
  document.querySelectorAll(".chip[data-val]").forEach(c => {
    if(["kids-lunch","dinner-party","festival","onam-sadya","ganesh-chaturthi","krishnashtami","birthday","potluck","sunday-lunch","bulk-cooking"].includes(c.dataset.val)) {
      c.classList.remove("on");
    }
  });
  el.classList.add("on");
  selectedOccasion = el.dataset.val;
  renderPayasamCard();
  renderFestivalBanner();
}

const PAYASAMS = [
  {key:"pal-ada", name:"Pal Ada Pradhaman", desc:"Milk, jaggery/sugar, rice ada", perPerson:"100ml", hint:"Simmer rice ada in milk and sugar/jaggery until thick, finish with ghee-fried cashews and raisins."},
  {key:"paruppu", name:"Paruppu Pradhaman", desc:"Moong dal, jaggery, coconut milk", perPerson:"100ml", hint:"Cook moong dal soft, mix with jaggery syrup and coconut milk, finish with ghee-fried coconut bits."},
  {key:"chakka", name:"Chakka Pradhaman", desc:"Jackfruit, jaggery, coconut milk", perPerson:"100ml", hint:"Cook ripe jackfruit down with jaggery until thick, then stir in coconut milk off the heat."},
];
let payasamPurpose = "own";
let payasamPicked = ["pal-ada","chakka"];

function togglePayasamPurpose(p){
  payasamPurpose = p;
  renderPayasamCard();
}
function togglePayasamPick(key){
  const i = payasamPicked.indexOf(key);
  if(i === -1) payasamPicked.push(key); else payasamPicked.splice(i,1);
  renderPayasamCard();
}
function renderPayasamCard(){
  const el = document.getElementById("payasam-card");
  if(!el) return;
  if(selectedOccasion !== "onam-sadya"){ el.style.display = "none"; el.innerHTML = ""; return; }
  el.style.display = "block";
  const isShare = payasamPurpose === "share";
  const existingInput = document.getElementById("payasam-count");
  const occCountEl = document.getElementById("occ-count");
  const occCountVal = occCountEl ? (parseInt(occCountEl.value) || 10) : 10;
  const preservedVal = existingInput ? existingInput.value : null;
  const countVal = preservedVal !== null ? preservedVal : (isShare ? 5 : occCountVal);
  el.innerHTML = `
    <div class="cook-card" style="margin-bottom:14px">
      <div class="cook-title">🍯 Just Making Payasam?</div>
      <div class="cook-sub">A lot of people skip the full Sadya but never skip this. What's it for?</div>
      <div style="display:flex;gap:8px;margin-bottom:12px">
        <div class="chip ${!isShare?'on':''}" style="flex:1;text-align:center;padding:10px" onclick="togglePayasamPurpose('own')">🏠 For our table</div>
        <div class="chip ${isShare?'on':''}" style="flex:1;text-align:center;padding:10px" onclick="togglePayasamPurpose('share')">🎁 To share with neighbours</div>
      </div>
      <label class="fl">Which payasam?</label>
      <div class="chips" style="margin-bottom:12px">
        ${PAYASAMS.map(p => `<div class="chip ${payasamPicked.includes(p.key)?'on':''}" onclick="togglePayasamPick('${p.key}')">${p.name}</div>`).join("")}
      </div>
      <label class="fl">${isShare ? "How many bowls / homes?" : "How many people?"}</label>
      <div class="input-row" style="margin-bottom:12px">
        <input type="number" id="payasam-count" value="${countVal}" min="1" max="200" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:10px;font-size:16px;font-family:inherit;font-weight:700">
      </div>
      <button class="gen-btn" style="margin-bottom:0" onclick="genPayasam()">Get Quantities</button>
      <div id="payasam-result"></div>
    </div>`;
}
function genPayasam(){
  const count = parseInt(document.getElementById("payasam-count").value) || (payasamPurpose==="share"?5:10);
  const picks = PAYASAMS.filter(p => payasamPicked.includes(p.key));
  const resEl = document.getElementById("payasam-result");
  if(!picks.length){ resEl.innerHTML = '<div class="empty" style="margin-top:10px"><p>Pick at least one payasam above.</p></div>'; return; }
  const isShare = payasamPurpose === "share";
  let html = `<div style="margin-top:12px">`;
  picks.forEach(p => {
    const qText = scaleQuantity(p.perPerson, count);
    html += `<div class="card" style="margin-bottom:8px;padding:12px 14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start">
        <div>
          <div style="font-size:14px;font-weight:600">${p.name}</div>
          <div style="font-size:11.5px;color:var(--ink-soft);margin-top:2px">${p.desc}</div>
        </div>
        <div style="text-align:right;flex-shrink:0;margin-left:12px">
          <div style="font-size:10px;color:var(--ink-faint)">${isShare?'per bowl':'per person'}</div>
          <div style="font-size:12px;color:var(--ink-soft)">${p.perPerson}</div>
          <div style="font-size:13px;font-weight:700;color:var(--accent)">Total: ${qText}</div>
        </div>
      </div>
    </div>`;
  });
  if(isShare){
    const names = picks.map(p=>p.name).join(" & ");
    const msg = `Happy Onam! 🌼 Made some ${names} today and wanted to share a bowl with you — will drop it by! 🍛`;
    html += `<button class="gen-btn" style="margin-top:4px" onclick="window.open('https://wa.me/?text='+encodeURIComponent(${JSON.stringify(msg)}),'_blank')">💬 Send "Bringing You Payasam" Message</button>`;
  }
  html += `</div>`;
  resEl.innerHTML = html;
}

const OCCASION_MENUS = {
  "kids-lunch": {
    label: "Kids' Class Lunch",
    note: "Simple, familiar, not too spicy. Easy to eat with hands or spoon.",
    menus: [
      {
        name: "South Indian Spread",
        courses: [
          {course:"Main", dish:"Sambar Rice + Ghee", perPerson:"250g rice, 100ml sambar"},
          {course:"Side", dish:"Potato Fry", perPerson:"80g potato"},
          {course:"Side", dish:"Curd", perPerson:"100ml curd"},
          {course:"Sweet", dish:"Kesari / Halwa", perPerson:"80g"},
          {course:"Drink", dish:"Buttermilk", perPerson:"150ml"},
        ]
      },
      {
        name: "North Indian Favourite",
        courses: [
          {course:"Main", dish:"Rajma + Steamed Rice", perPerson:"200g rice, 150g rajma gravy"},
          {course:"Side", dish:"Cucumber Raita", perPerson:"80ml"},
          {course:"Bread", dish:"Soft Phulka", perPerson:"2 phulkas"},
          {course:"Sweet", dish:"Gulab Jamun", perPerson:"2 pieces"},
        ]
      }
    ]
  },
  "dinner-party": {
    label: "Dinner Party",
    note: "Impressive but doable. Can be mostly prepped ahead.",
    menus: [
      {
        name: "Indian Spread",
        courses: [
          {course:"Starter", dish:"Paneer Tikka / Veg Seekh Kebab", perPerson:"3–4 pieces"},
          {course:"Main 1", dish:"Dal Makhani", perPerson:"150ml"},
          {course:"Main 2", dish:"Paneer Butter Masala / Chicken Curry", perPerson:"150g"},
          {course:"Bread", dish:"Butter Naan / Phulka", perPerson:"2–3 pieces"},
          {course:"Rice", dish:"Jeera Rice / Biryani", perPerson:"200g"},
          {course:"Raita", dish:"Boondi Raita", perPerson:"80ml"},
          {course:"Dessert", dish:"Gulab Jamun / Kheer", perPerson:"1 serving"},
        ]
      }
    ]
  },
  "festival": {
    label: "Festival / Puja",
    note: "Satvik where possible. No onion-garlic for traditional occasions.",
    menus: [
      {
        name: "Puja Prasad Spread",
        courses: [
          {course:"Rice", dish:"Lemon Rice + Coconut Rice", perPerson:"150g each"},
          {course:"Kuzhambu", dish:"Mor Kuzhambu", perPerson:"100ml"},
          {course:"Side", dish:"Raw Banana Poriyal + Beans Kootu", perPerson:"80g each"},
          {course:"Papad", dish:"Appalam", perPerson:"2 pieces"},
          {course:"Sweet", dish:"Payasam", perPerson:"150ml"},
          {course:"Pickle", dish:"Lemon Pickle", perPerson:"1 tbsp"},
        ]
      }
    ]
  },
  "onam-sadya": {
    label: "Onam Sadya",
    note: "The full traditional Kerala feast, served on a banana leaf. Vegetarian, no onion-garlic. Savoury dishes first, payasam to finish.",
    menus: [
      {
        name: "Traditional Onam Sadya",
        courses: [
          {course:"Rice", dish:"Rice + Ghee", perPerson:"250g", hint:"Cook rice soft, mound it on the leaf, top with a spoon of ghee."},
          {course:"Paruppu", dish:"Paruppu (Moong Dal)", perPerson:"60ml", hint:"Pressure-cook moong dal soft, mash lightly, season with turmeric and ghee."},
          {course:"Sambar", dish:"Sambar", perPerson:"100ml", hint:"Cook toor dal with tamarind, sambar powder, and mixed vegetables like drumstick and pumpkin."},
          {course:"Rasam", dish:"Tomato Rasam", perPerson:"80ml", hint:"Simmer tomato, tamarind, and rasam powder; temper with mustard, cumin, and curry leaves."},
          {course:"Curry", dish:"Aviyal", perPerson:"60g", hint:"Coarsely mash mixed vegetables with coconut-cumin paste and a dollop of coconut oil, no overcooking."},
          {course:"Curry", dish:"Olan", perPerson:"50g", hint:"Simmer ash gourd and black-eyed peas in coconut milk with a touch of coconut oil, no turmeric."},
          {course:"Curry", dish:"Kalan", perPerson:"50g", hint:"Cook raw banana and yam in a sour curd-coconut gravy, thickened slightly."},
          {course:"Thoran", dish:"Thoran (veg stir-fry)", perPerson:"50g", hint:"Stir-fry chopped cabbage or beans with grated coconut, mustard, and curry leaves."},
          {course:"Kootu", dish:"Kootu Curry", perPerson:"50g", hint:"Cook chickpeas and yam with coconut-cumin paste, top with a coconut-jaggery garnish."},
          {course:"Pachadi", dish:"Pineapple Pachadi", perPerson:"40g", hint:"Cook pineapple soft in jaggery, mix into whisked curd with a coconut-mustard tempering."},
          {course:"Pickle", dish:"Puli Inji + Mixed Pickle", perPerson:"1 tbsp", hint:"Simmer tamarind, ginger, and jaggery into a thick sweet-sour paste; store-bought pickle works fine too."},
          {course:"Papadam", dish:"Pappadam", perPerson:"2 pieces", hint:"Deep fry or roast directly over a flame until crisp."},
          {course:"Chips", dish:"Sweet & Salted Banana Chips (Nentharakkai)", perPerson:"20g each", hint:"Thin-slice raw banana, fry twice for crispness — once plain, once with a jaggery glaze."},
          {course:"Payasam", dish:"Pal Ada Pradhaman", perPerson:"100ml", hint:"Simmer rice ada in milk and sugar/jaggery until thick, finish with ghee-fried cashews and raisins."},
          {course:"Payasam", dish:"Paruppu Pradhaman", perPerson:"100ml", hint:"Cook moong dal soft, mix with jaggery syrup and coconut milk, finish with ghee-fried coconut bits."},
          {course:"Payasam", dish:"Chakka Pradhaman (Jackfruit)", perPerson:"100ml", hint:"Cook ripe jackfruit down with jaggery until thick, then stir in coconut milk off the heat."},
          {course:"Drink", dish:"Buttermilk", perPerson:"150ml", hint:"Whisk curd with water, a pinch of salt, and curry leaves or ginger."},
          {course:"Fruit", dish:"Pazham (Banana)", perPerson:"1", hint:"Just ripe Kerala bananas (nendran/palayankodan), served whole."},
        ]
      }
    ]
  },
  "ganesh-chaturthi": {
    label: "Ganesh Chaturthi",
    note: "Modak is the heart of it — this mixes the Maharashtrian spread with the South Indian kozhukattai/kadubu tradition. Pick what fits your household; you don't need everything. Vegetarian, no onion-garlic for the naivedyam items.",
    menus: [
      {
        name: "Modak & Naivedyam Spread",
        courses: [
          {course:"Sweet", dish:"Ukadiche Modak (steamed, coconut-jaggery)", perPerson:"3 pieces (~25g each)"},
          {course:"Sweet", dish:"Fried Modak", perPerson:"2 pieces"},
          {course:"Sweet", dish:"Kozhukattai / Kadubu (South Indian steamed modak)", perPerson:"3–4 pieces"},
          {course:"Savoury", dish:"Uppu Kozhukattai (savoury steamed dumpling)", perPerson:"2–3 pieces"},
          {course:"Sweet", dish:"Karanji", perPerson:"2 pieces"},
          {course:"Bread", dish:"Puran Poli", perPerson:"1 piece (~100g)"},
          {course:"Main", dish:"Varan Bhaat (dal + rice + ghee)", perPerson:"100ml dal, 150g rice"},
          {course:"Rice", dish:"Masale Bhat", perPerson:"150g"},
          {course:"Side", dish:"Khamang Kakdi (cucumber-coconut salad)", perPerson:"50g"},
          {course:"Snack", dish:"Sundal", perPerson:"50g"},
          {course:"Snack", dish:"Panchakajjaya", perPerson:"30g"},
          {course:"Sweet", dish:"Kesari / Rava Kesari", perPerson:"75g"},
          {course:"Sweet", dish:"Payasam (vermicelli or rice)", perPerson:"100ml"},
          {course:"Drink", dish:"Panakam (jaggery-pepper drink)", perPerson:"100ml"},
        ]
      }
    ]
  },
  "krishnashtami": {
    label: "Krishnashtami / Janmashtami",
    note: "Built around the midnight fast-breaking sweets and next-day prasad — North Indian and South Indian (Gokulashtami) traditions side by side. Vegetarian, sattvik.",
    menus: [
      {
        name: "Janmashtami / Gokulashtami Spread",
        courses: [
          {course:"Sweet", dish:"Makhan Mishri (fresh butter + rock candy)", perPerson:"20g butter + 5g mishri"},
          {course:"Sweet", dish:"Dhaniya Panjiri", perPerson:"30g"},
          {course:"Sweet", dish:"Panjiri (wheat, ghee, nuts)", perPerson:"30g"},
          {course:"Sweet", dish:"Kheer / Seviyan Kheer", perPerson:"100–150ml"},
          {course:"Sweet", dish:"Peda", perPerson:"2 pieces"},
          {course:"Ritual", dish:"Panchamrit (milk-curd-ghee-honey-jaggery, sipped)", perPerson:"1–2 tsp"},
          {course:"Snack", dish:"Navaneetham / Fresh Butter (South Indian)", perPerson:"20g"},
          {course:"Sweet", dish:"Nei Appam / Sweet Ghee Appam (Tamil)", perPerson:"2 pieces"},
          {course:"Snack", dish:"Kai Murukku (hand-shaped, Tamil)", perPerson:"3–4 pieces"},
          {course:"Snack", dish:"Vella Seedai (sweet fried rice-urad balls)", perPerson:"8–10 small pieces"},
          {course:"Snack", dish:"Uppu Seedai (savoury version)", perPerson:"8–10 small pieces"},
          {course:"Snack", dish:"Thenkuzhal Murukku", perPerson:"4–5 pieces"},
          {course:"Sweet", dish:"Verkadalai Urundai (peanut-jaggery ball)", perPerson:"2 pieces"},
          {course:"Sweet", dish:"Panchamirtham (Tamil banana-jaggery mix)", perPerson:"30–40g"},
          {course:"Sweet", dish:"Vella Aval (sweet poha)", perPerson:"50g"},
          {course:"Sweet", dish:"Paal Payasam", perPerson:"100ml"},
          {course:"Sweet", dish:"Panchakajjaya (Udupi/Mangalore jaggery-coconut-roasted gram naivedyam, Karnataka)", perPerson:"30g"},
          {course:"Snack", dish:"Kodubale (crunchy ring-shaped fried snack, Karnataka)", perPerson:"3–4 pieces"},
          {course:"Sweet", dish:"Thambittu Unde (roasted rice flour-jaggery ladoo, Karnataka)", perPerson:"2 pieces"},
          {course:"Sweet", dish:"Gasagase Payasa (poppy seed & coconut milk kheer, Karnataka)", perPerson:"100ml"},
          {course:"Fruit", dish:"Fresh fruits (banana, apple, pomegranate)", perPerson:"50g mixed"},
        ]
      }
    ]
  },
  "birthday": {
    label: "Birthday Party",
    note: "Fun, crowd-pleasing. Works for mixed age groups.",
    menus: [
      {
        name: "Party Menu",
        courses: [
          {course:"Starter", dish:"Pani Puri / Chaat Station", perPerson:"6–8 pieces"},
          {course:"Main", dish:"Pav Bhaji", perPerson:"2 pav + 150g bhaji"},
          {course:"Side", dish:"Veg Pulao + Raita", perPerson:"200g rice, 80ml raita"},
          {course:"Sweet", dish:"Birthday Cake", perPerson:"1 slice"},
          {course:"Drink", dish:"Nimbu Pani / Juice", perPerson:"200ml"},
        ]
      }
    ]
  },
  "potluck": {
    label: "Office Potluck",
    note: "Travels well. Room temperature ok. Easy to serve.",
    menus: [
      {
        name: "Potluck Dishes",
        courses: [
          {course:"Option 1", dish:"Pulao + Raita", perPerson:"200g rice, 80ml raita"},
          {course:"Option 2", dish:"Pasta Salad", perPerson:"150g"},
          {course:"Option 3", dish:"Sandwich Platter", perPerson:"2 sandwiches"},
          {course:"Snack", dish:"Samosa / Kachori", perPerson:"2 pieces"},
          {course:"Sweet", dish:"Brownie / Ladoo", perPerson:"1 piece"},
        ]
      }
    ]
  },
  "sunday-lunch": {
    label: "Sunday Family Lunch",
    note: "Relaxed, generous portions. Mix of ages.",
    menus: [
      {
        name: "South Indian Sunday",
        courses: [
          {course:"Kuzhambu", dish:"Vathal Kuzhambu + Rice", perPerson:"200g rice, 100ml kuzhambu"},
          {course:"Kootu", dish:"Chow Chow Kootu", perPerson:"100g"},
          {course:"Poriyal", dish:"Beans Poriyal", perPerson:"80g"},
          {course:"Rasam", dish:"Pepper Rasam + Rice", perPerson:"100ml rasam"},
          {course:"Curd", dish:"Curd Rice + Pickle", perPerson:"150g"},
          {course:"Sweet", dish:"Payasam / Kesari", perPerson:"100ml"},
          {course:"Papad", dish:"Appalam", perPerson:"2 pieces"},
        ]
      }
    ]
  },
  "bulk-cooking": {
    label: "Bulk Cooking / Meal Prep",
    note: "Freeze-friendly. Cooks once, eats all week.",
    menus: [
      {
        name: "Weekly Prep",
        courses: [
          {course:"Protein", dish:"Rajma (freeze well)", perPerson:"200g cooked"},
          {course:"Protein", dish:"Dal Makhani (freeze well)", perPerson:"150ml"},
          {course:"Grain", dish:"Brown Rice / Jeera Rice", perPerson:"200g cooked"},
          {course:"Sabzi", dish:"Mixed Veg Sabzi", perPerson:"100g"},
          {course:"Sauce", dish:"Tomato Onion Base (for any curry)", perPerson:"100ml"},
        ]
      }
    ]
  },
  "thanksgiving": {
    label: "Thanksgiving — Indian Style",
    note: "Indian flavours at the American table. Dishes that travel well and impress non-desi guests.",
    menus: [
      {
        name: "Indian Thanksgiving Spread",
        courses: [
          {course:"Appetizer", dish:"Samosa Chaat + Mint Chutney", perPerson:"3 pieces + 2 tbsp chutney"},
          {course:"Main", dish:"Butter Chicken / Paneer Makhani", perPerson:"150g"},
          {course:"Side", dish:"Jeera Rice", perPerson:"200g"},
          {course:"Side", dish:"Garlic Naan", perPerson:"2 pieces"},
          {course:"Salad", dish:"Kachumber Salad", perPerson:"80g"},
          {course:"Dessert", dish:"Kheer / Gulab Jamun", perPerson:"150ml / 2 pieces"},
        ]
      }
    ]
  },
  "diwali-party": {
    label: "Diwali Party for American Friends",
    note: "Not too spicy. Familiar textures. Introduce them to real Indian food gently.",
    menus: [
      {
        name: "Diwali Menu for Non-Desi Guests",
        courses: [
          {course:"Drinks", dish:"Mango Lassi / Rose Sharbat", perPerson:"200ml"},
          {course:"Snack", dish:"Paneer Tikka + Mint Chutney", perPerson:"4 pieces"},
          {course:"Snack", dish:"Vegetable Samosa", perPerson:"2 pieces"},
          {course:"Main 1", dish:"Butter Paneer / Butter Chicken (mild)", perPerson:"150g"},
          {course:"Main 2", dish:"Dal Makhani", perPerson:"100ml"},
          {course:"Bread", dish:"Garlic Naan", perPerson:"2 pieces"},
          {course:"Rice", dish:"Saffron Pulao", perPerson:"150g"},
          {course:"Dessert", dish:"Gulab Jamun + Vanilla Ice Cream", perPerson:"2 pieces + 1 scoop"},
        ]
      }
    ]
  },
  "game-day": {
    label: "Game Day Indian Snacks",
    note: "Finger food, room temperature friendly, easy to eat standing up.",
    menus: [
      {
        name: "Game Day Spread",
        courses: [
          {course:"Snack 1", dish:"Chicken Tikka Skewers + Chutney", perPerson:"4 skewers"},
          {course:"Snack 2", dish:"Samosa + Tamarind Chutney", perPerson:"3 pieces"},
          {course:"Snack 3", dish:"Pani Puri Station", perPerson:"6 pieces"},
          {course:"Snack 4", dish:"Bhel Puri in cups", perPerson:"1 cup"},
          {course:"Dip", dish:"Hummus + Naan Chips", perPerson:"50g + 4 chips"},
          {course:"Sweet", dish:"Ladoo / Barfi", perPerson:"2 pieces"},
        ]
      }
    ]
  },
};

function genOccasion() {
  const count = parseInt(document.getElementById("occ-count").value) || 10;
  const occ = selectedOccasion || "sunday-lunch";
  const menu = OCCASION_MENUS[occ];
  
  if (!menu) {
    document.getElementById("occ-result").innerHTML = '<div class="empty"><p>Select an occasion above.</p></div>';
    return;
  }

  const m = menu.menus[0]; // Use first menu for now
  const userDiet = profile.diet || "eggetarian";
  // Occasion/festival menus previously bypassed diet filtering entirely --
  // a vegan user could be shown Panchamrit (milk-curd-ghee-honey) with zero
  // warning. Reuses the same dietMismatchInText() already tested for the
  // regular meal-plan flow, rather than building separate, untested logic.
  // Filtering (not just flagging) matches the same safety-first rule used
  // everywhere else: vegetarian/vegan/jain never see a disallowed dish.
  // V01: the avoid list applies here too, not only the diet.
  const filteredCourses = m.courses.filter(c => !dietMismatchInText(c.dish, userDiet) && isAllowed(c.dish));
  const excludedCount = m.courses.length - filteredCourses.length;

  let html = `<div class="cook-card" style="margin-top:12px">
    <div class="cook-title">${menu.label} for ${count} people</div>
    <div class="cook-sub">${menu.note}</div>
    ${excludedCount > 0 ? `<div style="font-size:12px;color:var(--ink-faint);margin-bottom:8px">${excludedCount} item${excludedCount>1?'s':''} hidden -- not suitable for your ${userDiet} diet or your exclusions.</div>` : ''}
    <div style="margin-bottom:12px">`;

  filteredCourses.forEach(c => {
    // Scale quantities
    const qText = scaleQuantity(c.perPerson, count);
    html += `<div class="card" style="margin-bottom:8px;padding:12px 14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start">
        <div>
          <div style="font-size:10px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:3px">${c.course}</div>
          <div style="font-size:14px;font-weight:600">${c.dish}</div>
        </div>
        <div style="text-align:right;flex-shrink:0;margin-left:12px">
          <div style="font-size:10px;color:var(--ink-faint)">per person</div>
          <div style="font-size:12px;color:var(--ink-soft)">${c.perPerson}</div>
          <div style="font-size:13px;font-weight:700;color:var(--accent)">Total: ${qText}</div>
        </div>
      </div>
      <span class="tap tap-text" onclick="openVideo('${c.dish}','default')" style="font-size:10px;color:var(--mustard,#D9A404);cursor:pointer;font-weight:700;margin-top:6px;display:inline-block">🎥 Need a video?</span>
    </div>`;
  });

  html += `</div>
    <button class="copy-btn" onclick="copyOccasionPlan()">📋 Copy Shopping List</button>
  </div>`;

  if(m.courses && m.courses.length){
    lastOnamCourses = filteredCourses;
    lastOnamCount = count;
    potluckDishAssignment = {};
    html += renderPotluckCard();
  }

  document.getElementById("occ-result").innerHTML = html;
  document.getElementById("occ-result").scrollIntoView({behavior:"smooth"});
  if(m.courses && m.courses.length) renderPotluckDishes();
}

// ═══════ SADYA POTLUCK ═══════
let lastOnamCourses = null;
let lastOnamCount = 10;
let potluckParticipants = []; // [{name, phone}]
let potluckDishAssignment = {}; // dishIndex -> participantIndex (number) OR "order:<AppName>" (string)

// Same India/US split already used for the shopping list's delivery links --
// deliberately not hardcoding Blinkit/Zepto for everyone, which would break
// this identically for a US-based user the same way the shopping list once
// would have without this check.
function getOrderApps(){
  return isUS() ? ["Weee!", "Walmart+", "Amazon Fresh"] : ["BigBasket", "Blinkit", "Zepto"];
}

function renderPotluckCard(){
  return `<div class="cook-card" style="margin-top:12px">
    <div class="cook-title">🥭 Share the Duties</div>
    <div class="cook-sub">No one needs to make the whole spread alone. Add who's joining, then for each item mark who's cooking it -- or that it's simply being ordered in.</div>
    <label class="fl">Who's joining?</label>
    <div id="potluck-pills" style="margin-bottom:10px"></div>
    <input type="text" id="potluck-name-input" placeholder="Name" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:10px;font-size:14px;font-family:inherit;box-sizing:border-box;margin-bottom:6px" onkeydown="if(event.key==='Enter'){event.preventDefault();addPotluckParticipant();}">
    <div id="potluck-phone-toggle" onclick="togglePotluckPhoneField()" style="font-size:12px;color:var(--accent,#5C7A29);font-weight:600;cursor:pointer;margin-bottom:10px">+ Add their WhatsApp number (optional -- you can just pick them from your contacts later instead)</div>
    <input type="text" id="potluck-phone-input" placeholder="WhatsApp number" style="display:none;width:100%;padding:10px;border:1px solid var(--border);border-radius:10px;font-size:14px;font-family:inherit;box-sizing:border-box;margin-bottom:10px" onkeydown="if(event.key==='Enter'){event.preventDefault();addPotluckParticipant();}">
    <button class="copy-btn" style="margin:0 0 16px;width:100%" onclick="addPotluckParticipant()">Add</button>
    <label class="fl">Who's handling what?</label>
    <div id="potluck-dishes"></div>
  </div>`;
}

function renderPotluckPills(){
  const el = document.getElementById("potluck-pills");
  if(!el) return;
  if(!potluckParticipants.length){ el.innerHTML = '<div style="font-size:12px;color:var(--ink-faint)">No one added yet.</div>'; return; }
  el.innerHTML = potluckParticipants.map((p,i) =>
    `<span style="display:inline-flex;align-items:center;gap:6px;background:var(--accent-light);color:var(--accent-dark);border-radius:20px;padding:5px 10px 5px 14px;font-size:13px;font-weight:600;margin:0 6px 6px 0">${p.name}${p.phone ? ' 📱' : ''} <span style="cursor:pointer;font-weight:900" onclick="removePotluckParticipant(${i})">✕</span></span>`
  ).join("");
}

function togglePotluckPhoneField(){
  const input = document.getElementById("potluck-phone-input");
  const toggle = document.getElementById("potluck-phone-toggle");
  if(!input) return;
  const showing = input.style.display !== "none";
  input.style.display = showing ? "none" : "block";
  if(toggle) toggle.style.display = showing ? "block" : "none";
  if(!showing) input.focus();
}

function addPotluckParticipant(){
  const nameInput = document.getElementById("potluck-name-input");
  const phoneInput = document.getElementById("potluck-phone-input");
  const toggle = document.getElementById("potluck-phone-toggle");
  const name = (nameInput.value || "").trim();
  const phone = (phoneInput.value || "").trim();
  if(!name) return;
  potluckParticipants.push({name, phone});
  nameInput.value = "";
  phoneInput.value = "";
  phoneInput.style.display = "none"; // reset to the simple name-only state for the next add
  if(toggle) toggle.style.display = "block";
  nameInput.focus();
  renderPotluckPills();
  renderPotluckDishes();
}

function removePotluckParticipant(i){
  potluckParticipants.splice(i,1);
  // Fix up existing assignments: drop any pointing at the removed person,
  // shift down any pointing at someone after them. Assignments can now also
  // be a string ("order:Blinkit") for items marked as ordered in rather than
  // cooked by someone -- those are untouched by person-index changes, so
  // skip them here rather than let a string/number comparison silently do
  // the wrong thing.
  const updated = {};
  Object.keys(potluckDishAssignment).forEach(dishIdx => {
    const p = potluckDishAssignment[dishIdx];
    if(typeof p === "string"){ updated[dishIdx] = p; return; } // "order:X" -- unaffected by person removal
    if(p === i) return; // unassign
    updated[dishIdx] = p > i ? p - 1 : p;
  });
  potluckDishAssignment = updated;
  renderPotluckPills();
  renderPotluckDishes();
}

function assignPotluckDish(dishIdx, participantIdx){
  if(potluckDishAssignment[dishIdx] === participantIdx){
    delete potluckDishAssignment[dishIdx]; // tap again to unassign
  } else {
    potluckDishAssignment[dishIdx] = participantIdx;
  }
  renderPotluckDishes();
}

function assignPotluckOrder(dishIdx, appName){
  const key = "order:" + appName;
  if(potluckDishAssignment[dishIdx] === key){
    delete potluckDishAssignment[dishIdx]; // tap again to unassign
    delete potluckOrderConfirmed[dishIdx]; // clear any confirmation too
  } else {
    potluckDishAssignment[dishIdx] = key; // overwrites any prior person assignment too
    delete potluckOrderConfirmed[dishIdx]; // new assignment starts unconfirmed
    // NOTE: no household-memory signal fires here anymore. Tapping this
    // only marks intent ("I'm going to order this") -- Vaara previously
    // recorded that as if it were a completed outcome, which meant every
    // signal in the "ordered_in" bucket was actually just a click, not
    // proof anyone followed through. See confirmPotluckOrder() below for
    // where the real signal now fires -- on actual confirmation, not intent.
  }
  renderPotluckDishes();
}

// Closes the gap between "tapped an order link" and "actually ordered it."
// A small, honest step toward Vaara knowing more of what really happened
// after someone leaves for Zepto/Blinkit -- not cart integration (blocked,
// no API access exists for that), just accurate outcome tracking instead
// of mistaking a click for a completed purchase.
function confirmPotluckOrder(dishIdx){
  potluckOrderConfirmed[dishIdx] = true;
  if(lastOnamCourses && lastOnamCourses[dishIdx]){
    recordHouseholdSignal(lastOnamCourses[dishIdx].dish, "ordered_in");
  }
  renderPotluckDishes();
}

let potluckOrderConfirmed = {}; // dishIndex -> true, once actually confirmed ordered

function renderPotluckDishes(){
  const el = document.getElementById("potluck-dishes");
  if(!el || !lastOnamCourses) return;
  const orderApps = getOrderApps();
  el.innerHTML = lastOnamCourses.map((c, i) => {
    const qText = scaleQuantity(c.perPerson, lastOnamCount);
    const raw = potluckDishAssignment.hasOwnProperty(i) ? potluckDishAssignment[i] : null;
    const assignedIdx = typeof raw === "number" ? raw : null;
    const orderedVia = typeof raw === "string" && raw.startsWith("order:") ? raw.slice(6) : null;
    const orderConfirmed = !!potluckOrderConfirmed[i];
    const personChips = potluckParticipants.map((p, pi) =>
      `<div class="chip ${assignedIdx===pi?'on':''}" style="padding:5px 11px;font-size:12px" onclick="assignPotluckDish(${i},${pi})">${p.name}</div>`
    ).join("");
    const orderChips = orderApps.map(app =>
      `<div class="chip ${orderedVia===app?'on':''}" style="padding:5px 11px;font-size:12px" onclick="assignPotluckOrder(${i},'${app.replace(/'/g,"\\'")}')">🛒 ${app}</div>`
    ).join("");
    const assignedName = assignedIdx !== null ? potluckParticipants[assignedIdx].name : null;
    let statusText = "Not claimed yet";
    if(assignedName) statusText = "Assigned to " + assignedName;
    else if(orderedVia && orderConfirmed) statusText = "✓ Ordered via " + orderedVia;
    else if(orderedVia) statusText = "Ordering via " + orderedVia + " — not confirmed yet";
    const confirmButton = (orderedVia && !orderConfirmed)
      ? `<button style="background:#5C7A29;color:#fff;border:none;border-radius:18px;padding:7px 12px;font-size:11px;font-weight:700;cursor:pointer" onclick="confirmPotluckOrder(${i})">✓ Actually ordered it</button>`
      : `<button style="background:${assignedIdx!==null?'#25D366':'var(--border)'};color:${assignedIdx!==null?'#fff':'var(--ink-faint)'};border:none;border-radius:18px;padding:7px 12px;font-size:11px;font-weight:700;cursor:${assignedIdx!==null?'pointer':'default'}" ${assignedIdx!==null?`onclick="sendPotluckDishWA(${i})"`:'disabled'}>💬 Send</button>`;
    return `<div class="card" style="margin-bottom:8px;padding:12px 14px">
      <div style="font-size:10px;font-weight:700;color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:3px">${c.course}</div>
      <div style="font-size:14px;font-weight:600;margin-bottom:8px">${c.dish} <span style="font-size:11.5px;color:var(--ink-soft);font-weight:400">· ${qText} total</span></div>
      ${potluckParticipants.length ? `<div class="chips" style="margin-bottom:6px">${personChips}</div>` : `<div style="font-size:11.5px;color:var(--ink-faint);margin-bottom:6px">Add people above to assign this dish to someone.</div>`}
      <div class="chips" style="margin-bottom:8px">${orderChips}</div>
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span style="font-size:11px;color:var(--ink-faint)">${statusText}</span>
        ${confirmButton}
      </div>
    </div>`;
  }).join("");
}

function normalizeIndianPhone(phone){
  const digits = (phone || "").replace(/[^0-9]/g, "");
  if(!digits) return null;
  if(digits.length === 10) return "91" + digits;
  if(digits.length === 11 && digits.startsWith("0")) return "91" + digits.slice(1);
  if(digits.length >= 11) return digits; // assume country code already included
  return null;
}

function sendPotluckDishWA(dishIdx){
  const participantIdx = potluckDishAssignment[dishIdx];
  if(participantIdx === undefined) return;
  const person = potluckParticipants[participantIdx];
  const dish = lastOnamCourses[dishIdx];
  if(!person || !dish) return;
  trackEvent("potluck_dish_sent", { featureName: selectedOccasion || "unknown" });
  const qText = scaleQuantity(dish.perPerson, lastOnamCount);
  // Was hardcoded "Onam Sadya" regardless of which occasion was actually
  // selected -- since this potluck card now works for any occasion (not
  // just Onam), someone assigned a Krishnashtami dish would have gotten a
  // message about "our Onam Sadya," which is just wrong. Pulls the real
  // occasion label instead, with a generic fallback if it's ever missing.
  const occasionLabel = (OCCASION_MENUS[selectedOccasion] && OCCASION_MENUS[selectedOccasion].label) || "our get-together";
  const msg = `Hey ${person.name}! For ${occasionLabel} (~${lastOnamCount} people), could you bring:\n\n• ${dish.dish} — ${qText}\n  ${dish.hint || ""}\n\nThanks so much! 🌼`;
  const number = normalizeIndianPhone(person.phone);
  const url = number
    ? `https://wa.me/${number}?text=${encodeURIComponent(msg)}`
    : `https://wa.me/?text=${encodeURIComponent(msg)}`;
  window.open(url, "_blank");
}

function scaleQuantity(perPerson, count) {
  // Parse and scale quantity strings like "200g", "2 pieces", "150ml"
  const text = perPerson;
  // Extract numbers and multiply
  return text.replace(/([0-9]+(?:\.[0-9]+)?)/g, (match) => {
    const scaled = Math.ceil(parseFloat(match) * count);
    return scaled.toLocaleString();
  }).replace(/per person/g, "total");
}

function copyOccasionPlan() {
  const count = parseInt(document.getElementById("occ-count").value) || 10;
  const occ = selectedOccasion || "sunday-lunch";
  const menu = OCCASION_MENUS[occ];
  if (!menu) return;
  
  var sep2 = "------------------------------";
  var parts = [menu.label + " for " + count + " people", sep2, ""];
  menu.menus[0].courses.forEach(function(c2) {
    parts.push(c2.course + ": " + c2.dish);
    parts.push("  Total: " + scaleQuantity(c2.perPerson, count));
    parts.push("");
  });
  var text = parts.join("\n");
  
  navigator.clipboard.writeText(text).then(() => {
    toast("Shopping list copied! ✓");
  }).catch(() => toast("Select and copy manually."));
}

