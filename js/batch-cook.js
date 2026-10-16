// Vaara — batch-cook.js
// ═══════ BATCH COOK (US) ═══════
const BATCH_COOK_DISHES = [
  {name:"Dal Tadka", time:40, fridge:"5 days", freezer:"3 months", protein:"dal", g:10, diet:["vegetarian","eggetarian","vegan","non-veg"]},
  {name:"Rajma", time:60, fridge:"5 days", freezer:"3 months", protein:"rajma", g:12, diet:["vegetarian","eggetarian","vegan","non-veg"]},
  {name:"Channa Masala", time:45, fridge:"5 days", freezer:"3 months", protein:"channa", g:12, diet:["vegetarian","eggetarian","vegan","non-veg"]},
  {name:"Paneer Butter Masala", time:30, fridge:"4 days", freezer:"1 month", protein:"paneer", g:14, diet:["vegetarian","eggetarian"]},
  {name:"Chicken Curry", time:45, fridge:"4 days", freezer:"3 months", protein:"chicken", g:25, diet:["non-veg","eggetarian"]},
  {name:"Palak Dal", time:35, fridge:"4 days", freezer:"2 months", protein:"dal", g:10, diet:["vegetarian","eggetarian","vegan","non-veg"]},
  {name:"Jeera Rice", time:20, fridge:"4 days", freezer:"2 months", protein:"rava", g:4, diet:["vegetarian","eggetarian","vegan","jain","non-veg"]},
  {name:"Soya Chunks Curry", time:30, fridge:"4 days", freezer:"2 months", protein:"soya", g:14, diet:["vegetarian","eggetarian","vegan","non-veg"]},
  {name:"Marinated Grilled Chicken", time:40, fridge:"3 days", freezer:"3 months", protein:"chicken", g:25, diet:["non-veg"]},
];

function genBatchCook(){
  const diet = profile.diet || "eggetarian";
  const prepDays = parseInt(document.querySelector(".chip.on[data-val]")?.dataset?.val || "3");
  const eligible = BATCH_COOK_DISHES.filter(d => d.diet.includes(diet));
  const picked = eligible.slice(0, Math.min(prepDays + 1, eligible.length));
  // Sort by cook time — longest first
  picked.sort((a,b) => b.time - a.time);
  let html = `<div style="font-size:13px;font-weight:700;color:var(--ink);margin-bottom:10px">Cook in this order — longest first:</div>`;
  picked.forEach((d,i) => {
    html += `<div class="card" style="margin-bottom:8px;padding:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start">
        <div>
          <div style="font-size:12px;font-weight:700;color:var(--accent);margin-bottom:2px">Step ${i+1}</div>
          <div style="font-size:15px;font-weight:700">${d.name}</div>
          <div style="font-size:11px;color:var(--ink-faint);margin-top:3px">⏱ ${d.time} mins · ~${d.g}g protein per serving</div>
        </div>
        <div style="text-align:right;flex-shrink:0;margin-left:10px">
          <div style="font-size:10px;color:var(--ink-faint)">Fridge</div>
          <div style="font-size:11px;font-weight:600">${d.fridge}</div>
          <div style="font-size:10px;color:var(--ink-faint);margin-top:3px">Freezer</div>
          <div style="font-size:11px;font-weight:600">${d.freezer}</div>
        </div>
      </div>
      <span class="tap tap-text" onclick="openVideo('${d.name}','default')" style="font-size:11px;color:var(--mustard,#D9A404);cursor:pointer;font-weight:700;margin-top:6px;display:inline-block">🎥 Need a video?</span>
    </div>`;
  });
  const totalTime = picked.reduce((s,d) => s+d.time, 0);
  html += `<div style="font-size:12px;color:var(--ink-soft);text-align:center;margin-top:8px">Total cook time: ~${totalTime} mins · ${picked.length} dishes ready to go</div>`;
  document.getElementById("batch-result").innerHTML = html;
}

// ═══════ FESTIVAL BANNERS ═══════
// Shows a festive banner (photo + greeting + a short "what else you'll
// need" list + a one-tap wishes share) on the Occasions tab while a
// festival window is active. Regional/lunar festival dates shift every
// year, so `start`/`end`/`mainDay` below are THIS YEAR's actual dates and
// need updating annually — they will not auto-correct themselves.
// Add future festivals (Ganesh Chaturthi, Janmashtami, etc.) as new
// entries here once their content is ready; renderFestivalBanner() and
// the HTML slot on the Occasions tab don't need to change per festival.
const FESTIVALS = [
  {
    key: "onam-2026",
    name: "Onam",
    occasionVal: "onam-sadya", // ties this festival to the matching chip in the occasion picker
    start: "2026-08-15",   // Athachamayam kicks off roughly this far ahead of Thiruvonam
    end: "2026-09-02",     // kept up a little past Thiruvonam for late celebrators
    mainDay: "2026-08-26", // Thiruvonam itself
    image: "onam-pookalam.jpg",
    imageAlt: "A colorful pookalam (flower rangoli) for Onam",
    credit: {
      text: "Photo by Joydeep Sensarma on Unsplash",
      photoUrl: "https://unsplash.com/photos/a-colorful-painting-of-a-woman-on-the-ground-JHD7HfCycVg?utm_source=unsplash&utm_medium=referral&utm_content=creditCopyText",
    },
    greeting: "Happy Onam! 🌼",
    essentials: [
      "Banana leaves — buy a few extra, Sadya is always served on one and guest counts tend to run bigger than a normal Sunday lunch",
      "Fresh flowers for a pookalam — marigold, chrysanthemum, and banana-stem slices are the easiest to find",
      "Extra buttermilk and payasam bowls — for the bigger table Onam usually brings",
    ],
    shareMsg: "Happy Onam! 🌼 Wishing you a Sadya full of good food and good company. Ashamsakal!",
    inviteMsg: "Happy Onam! 🌼 We're putting together a Sadya and would love for you to join us — full spread on a banana leaf, the works! Let me know if you can make it 😊🍛",
  },
  {
    key: "janmashtami-2026",
    name: "Janmashtami",
    occasionVal: "krishnashtami", // matches the existing Krishnashtami/Janmashtami chip
    start: "2026-08-30",
    end: "2026-09-05",
    mainDay: "2026-09-04", // Krishna Janmashtami, Bhadrapada Ashtami
    image: "janmashtami-spread.jpg",
    imageAlt: "A festive prasad spread with murukku, fruits, and flowers",
    greeting: "Happy Janmashtami! 🦚",
    essentials: [
      "Tulsi leaves and fresh flowers — for decorating the Krishna idol or picture before the midnight puja",
      "Extra milk, curd, and butter — panchamrit and the neivedyam offering both need more than a normal day",
      "A banana leaf and a small silver or steel bowl set aside just for the offering, separate from everyday dishes",
    ],
    shareMsg: "Happy Janmashtami! 🦚 Wishing you a day full of Krishna's blessings, good food, and good company.",
    inviteMsg: "Happy Janmashtami! 🦚 We're putting together a small spread, seedai, murukku, payasam, the works, would love for you to join us! Bring a dish if you'd like, I'm splitting up who's making what so nobody's stuck doing it all.",
  },
];

