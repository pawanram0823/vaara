// Vaara — tiffin.js
function mapDietForTiffin(diet) {
  if (diet === "vegan") return "vegan";
  if (diet === "vegetarian" || diet === "jain") return "vegetarian";
  return "eggetarian"; // eggetarian, non-veg
}

function selTiffinAge(el) {
  document.querySelectorAll(".chips .chip[data-val]").forEach(c => {
    if (["toddler","young","preteen"].includes(c.dataset.val)) c.classList.remove("on");
  });
  el.classList.add("on");
  tiffinAge = el.dataset.val;
}

function selTiffinDiet(el) {
  document.querySelectorAll(".chips .chip[data-val]").forEach(c => {
    if (["eggetarian","vegetarian","vegan"].includes(c.dataset.val)) c.classList.remove("on");
  });
  el.classList.add("on");
  tiffinDiet = el.dataset.val;
  tiffinDietUserSet = true;
}

// Syncs the tiffin diet chip to the household's real diet the first time
// Kids Lunch is opened (fix list secondary item: "defaults to eggetarian").
// Never overrides a choice the parent already made themselves.
function syncTiffinDietToProfile() {
  if (tiffinDietUserSet) return;
  const mapped = mapDietForTiffin(getEffectiveDiet());
  tiffinDiet = mapped;
  document.querySelectorAll(".chips .chip[data-val]").forEach(c => {
    if (["eggetarian","vegetarian","vegan"].includes(c.dataset.val)) {
      c.classList.toggle("on", c.dataset.val === mapped);
    }
  });
}

function genTiffin() {
  const name = document.getElementById("tiffin-name").value.trim() || "your child";
  const avoid = document.getElementById("tiffin-avoid").value.toLowerCase();
  // Check the box's own protein tag too, not just its display name -- an
  // entry's avoid-relevant ingredient can be tagged (e.g. protein:"paneer")
  // without appearing in the box text itself. Fix list item 1 (Kids Lunch).
  const pool = (TIFFIN_DB[tiffinAge]?.[tiffinDiet] || TIFFIN_DB.young.eggetarian)
    .filter(t => !avoid || !avoid.split(",").some(a => matchesAvoidTerm(t.box, a.trim()) || matchesAvoidTerm(t.protein||"", a.trim())));

  // Real bug: when the avoid list filtered out every single option for this
  // age+diet combo, the loop below silently never pushed anything into
  // `picks` -- no error, just five blank-looking days with nothing in them.
  // Never fall back to an unfiltered pool here (that would risk serving an
  // avoided food to a child); instead tell the parent plainly so they can
  // loosen the avoid list themselves.
  if (!pool.length) {
    document.getElementById("tiffin-results").innerHTML = `<div class="card" style="margin-top:12px;padding:14px;font-size:13px;color:var(--ink-soft)">
      Couldn't find any ${tiffinDiet} tiffin options for this age group that also avoid everything listed. Try removing one of the "won't eat" items and generate again.
    </div>`;
    return;
  }

  const days = ["Monday","Tuesday","Wednesday","Thursday","Friday"];
  const used = new Set();
  const picks = [];
  for (let i = 0; i < 5; i++) {
    let item, att = 0;
    do { item = pool[Math.floor(Math.random() * pool.length)]; att++; }
    while (used.has(item?.box) && att < 20);
    if (item) { used.add(item.box); picks.push(item); }
  }

  const ageLabel = {toddler:"1–3 years", young:"4–8 years", preteen:"9–12 years"}[tiffinAge];
  let html = `<div class="cook-card" style="margin-top:12px">
    <div class="cook-title">${name}'s Tiffin Week</div>
    <div class="cook-sub">${ageLabel} · ${tiffinDiet.charAt(0).toUpperCase()+tiffinDiet.slice(1)}</div>`;

  picks.forEach((p, i) => {
    html += `<div class="card" style="margin-bottom:8px;padding:12px 14px">
      <div class="card-top" style="margin-bottom:6px">
        <span class="day-name">${days[i]}</span>
      </div>
      <div class="mv">${p.box}</div>
      <div class="ptags" style="margin-top:6px">
        <span class="ptag">${p.protein}</span>
        <span class="ptag" style="background:#EFF6FF;color:#1D4ED8">~${p.g}g protein</span>
        ${p.note ? `<span class="ptag" style="background:var(--mustard-light,#FBF0D9);color:#92650A">💡 ${p.note}</span>` : ""}
      </div>
    </div>`;
  });

  html += "</div>";
  document.getElementById("tiffin-results").innerHTML = html;
}


