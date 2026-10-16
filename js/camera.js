// Vaara — camera.js
// ═══════ CAMERA ═══════
let importedPlan = null;

// ═══════ SAVED RECIPES ═══════
// For recipes/reels found on Instagram, YouTube, etc. — Instagram content can't
// be auto-imported (no public way to fetch a post's contents from a link), so
// this is a simple personal bookmark instead: name the dish, paste the link,
// optionally note anything ("use less chilli"), and it stays inside Vaara so
// nobody has to go hunting back through their Insta saves to find it again.
function getSavedRecipes(){
  try { return JSON.parse(localStorage.getItem("vaara_saved_recipes") || "[]"); }
  catch(e){ return []; }
}
function setSavedRecipes(list){
  try { localStorage.setItem("vaara_saved_recipes", JSON.stringify(list)); } catch(e){}
}
function addSavedRecipe(){
  const nameEl = document.getElementById("saved-recipe-name");
  const urlEl = document.getElementById("saved-recipe-url");
  const noteEl = document.getElementById("saved-recipe-note");
  const name = nameEl.value.trim();
  let url = urlEl.value.trim();
  const note = noteEl.value.trim();
  if(!name){ toast("Give the dish a name first."); return; }
  if(url && !/^https?:\/\//i.test(url)) url = "https://" + url;
  const list = getSavedRecipes();
  list.unshift({ id: Date.now(), name, url, note, savedAt: new Date().toISOString() });
  setSavedRecipes(list);
  nameEl.value = ""; urlEl.value = ""; noteEl.value = "";
  toast("Saved! Find it below anytime.");
  renderSavedRecipes();
}
function deleteSavedRecipe(id){
  setSavedRecipes(getSavedRecipes().filter(r => r.id !== id));
  renderSavedRecipes();
}
// Copies the dish name so it can be pasted straight into any meal slot on the
// Plan tab — reuses the existing tap-to-edit cell instead of building a whole
// separate day/meal picker UI just for this.
function useSavedRecipeInPlan(id){
  const rec=getSavedRecipes().find(r=>r.id===id);
  const name=rec?String(rec.name):"";
  if(!name){ toast("Couldn't find that saved dish."); return; }
  navigator.clipboard.writeText(name).then(()=>{
    toast("Copied! Go to Plan, tap any meal, and paste it in.");
  }).catch(()=>toast("Couldn't copy. Just type the name into any meal slot on Plan."));
}
function renderSavedRecipes(){
  const el = document.getElementById("saved-recipes-list");
  if(!el) return;
  const list = getSavedRecipes();
  if(!list.length){
    el.innerHTML = `<div style="text-align:center;padding:16px 8px;color:var(--ink-faint);font-size:13px">Nothing saved yet — paste a link above to keep track of what you find.</div>`;
    return;
  }
  // V11 (7 Oct 2026 audit): name, note and link were interpolated into HTML raw.
  // Everything user-typed is now escaped, the link must be http(s), and the
  // buttons carry only the numeric id, never the text.
  const safeUrl=u=>{ try{ const x=new URL(String(u)); return (x.protocol==="https:"||x.protocol==="http:")?x.href:""; }catch(e){ return ""; } };
  el.innerHTML = list.map(r => {
    const id=Number(r.id)||0;
    const href=r.url?safeUrl(r.url):"";
    return `
    <div style="background:var(--white);border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div style="font-weight:700;font-size:13px">${escapeHtml(r.name)}</div>
        <button type="button" onclick="deleteSavedRecipe(${id})" aria-label="Remove ${escapeHtml(r.name)}" style="font-size:14px;color:var(--ink-faint);cursor:pointer;flex-shrink:0;background:none;border:none;min-width:36px;min-height:36px" title="Remove">✕</button>
      </div>
      ${r.note ? `<div style="font-size:12px;color:var(--ink-soft);margin-top:2px">${escapeHtml(r.note)}</div>` : ""}
      <div style="display:flex;gap:14px;margin-top:8px;align-items:center">
        ${href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="font-size:12px;color:var(--accent);font-weight:700;text-decoration:none;min-height:36px;display:inline-flex;align-items:center">🔗 Open link</a>` : ""}
        <button type="button" onclick="useSavedRecipeInPlan(${id})" style="font-size:12px;color:var(--accent);font-weight:700;cursor:pointer;background:none;border:none;min-height:36px;padding:0">📅 Copy name to use in Plan</button>
      </div>
    </div>`;
  }).join("");
}


async function handlePhoto(input, mode) {
  const file = input.files[0];
  if (!file) return;

  // Show loading
  document.getElementById('camera-loading').style.display = 'block';
  if (mode === 'fridge') document.getElementById('fridge-result').style.display = 'none';
  if (mode === 'import') document.getElementById('import-result').style.display = 'none';

  // FIX: this used to send the raw, uncompressed file -- large phone photos
  // could silently exceed Netlify's payload limit and fail in ways
  // indistinguishable from a bad photo. Now uses the same compression as the
  // onboarding photo flow, consistently across every camera path in the app.
  //
  // CRITICAL FIX: this call used to sit OUTSIDE the try/catch below. If image
  // decoding fails for any reason (a very common real case: iPhone photos
  // saved as HEIC, which most browsers' <img> tag cannot decode at all),
  // the promise rejects with zero visible error -- no message shown, no
  // network request ever sent, nothing in any Netlify log, because the
  // request never left the browser. Wrapping it here makes that failure
  // visible instead of silent.
  let base64;
  try {
    base64 = await compressImageForUpload(file);
  } catch (e) {
    document.getElementById('camera-loading').style.display = 'none';
    alert("Couldn't read that photo. This often happens with iPhone photos saved as HEIC — try taking the photo again, or choose a JPG/PNG from your gallery instead.");
    return;
  }

  // compressImageForUpload always re-encodes as JPEG regardless of the
  // original file type, so mediaType must match that, not file.type --
  // otherwise a PNG upload would be labeled image/png while actually
  // containing JPEG bytes, which the vision API could reject or misread.
  const mediaType = 'image/jpeg';

  try {
    const response = await fetch('/.netlify/functions/vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageData: base64, mediaType, mode })
    });

    if (!response.ok) {
      let detail = '';
      try { const errBody = await response.json(); detail = errBody.error || ''; } catch(e) {}
      throw new Error('Function error: ' + response.status + (detail ? ' — ' + detail : ''));
    }
    const data = await response.json();
    document.getElementById('camera-loading').style.display = 'none';

    if (mode === 'fridge') renderFridgeResult(data);
    if (mode === 'import') renderImportResult(data);

  } catch (err) {
    document.getElementById('camera-loading').style.display = 'none';
    console.error('Camera error:', err);
    toast('Camera failed: ' + err.message);
  }

  // Reset input so same photo can be re-uploaded
  input.value = '';
}

function renderFridgeResult(data) {
  const el = document.getElementById('fridge-result');
  el.style.display = 'block';

  // Ingredients — matches the same honesty differentiation as the
  // suggestions section below: only blame photo clarity in the genuine
  // empty case, not when it's actually a server error or parse failure.
  const ings = data.ingredients || [];
  const ingredientsMsg = ings.length ? ings.join(', ')
    : data.raw ? "Got a response but couldn't parse it — a bug on our end, not your photo."
    : data.error ? "Scan failed — " + data.error + ". Not your photo, a server issue."
    : 'Could not read ingredients clearly.';
  document.getElementById('fridge-ingredients').textContent = ingredientsMsg;

  // Suggestions
  const sugg = data.suggestions || [];
  const sugEl = document.getElementById('fridge-suggestions');
  if (!sugg.length) {
    // Same honesty fix as surpriseMePhoto: data.raw means the AI responded but
    // its output didn't parse as JSON (a real bug), which is a different
    // problem than the AI genuinely seeing nothing usable in the photo — only
    // the latter should ever say the photo wasn't clear.
    if (data.raw) {
      sugEl.innerHTML = "<div class='empty'><div class='empty-icon'>&#x1F937;</div><p>Got a response but couldn't parse it properly — that's a bug on our end, not your photo. Try again.</p></div>";
      console.error("vision.js returned unparsed output:", data.raw);
    } else if (data.error) {
      sugEl.innerHTML = "<div class='empty'><div class='empty-icon'>&#x1F937;</div><p>Photo scan failed — " + data.error + ". This is a server issue, not your photo.</p></div>";
    } else {
      sugEl.innerHTML = "<div class='empty'><div class='empty-icon'>&#x1F937;</div><p>Couldn't identify anything usable in that photo. Try a clearer shot.</p></div>";
    }
    return;
  }
  sugEl.innerHTML = sugg.map(s => `
    <div class="lc">
      <div class="lc-dish">${s.meal}</div>
      <div class="lc-meth">Uses: ${(s.uses || []).join(', ')}</div>
      <div style="margin-top:8px;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <a href="${getVideoUrl(s.meal, (profile.cuisine||[])[0])}" target="_blank" style="font-size:12px;color:var(--accent,#5C7A29);text-decoration:none;font-weight:600">🎥 Need a video?</a>
        ${getIngredientKey(s.meal)?`<span onclick="addRecipeToGroceryList('${s.meal.replace(/'/g,"\\'")}',this)" style="font-size:12px;color:var(--accent,#5C7A29);cursor:pointer;font-weight:600">🛒 Add ingredients</span>`:''}
        <span onclick="sendDishToCook('${s.meal.replace(/'/g,"\\'")}',this)" style="font-size:12px;color:var(--accent,#5C7A29);cursor:pointer;font-weight:600">📋 Send to Cook</span>
      </div>
    </div>`).join('');
}

let importedRawPlan = null;

function renderImportResult(data) {
  const el = document.getElementById('import-result');
  el.style.display = 'block';
  const days = data.days || [];
  // Catch both a fully empty result AND a result where every day has no meals filled in --
  // both mean this wasn't a day-by-day meal plan, most often because it was actually
  // a grocery list or fridge photo used in the wrong feature.
  const hasAnyMeal = days.some(d => d.breakfast || d.lunch || d.dinner || d.snack);
  if (!days.length || !hasAnyMeal) {
    if (data.raw) {
      // Same honesty fix as the other camera flows: the AI responded, but its
      // output didn't parse as the expected day-by-day JSON -- a real bug,
      // not evidence the photo was the wrong kind or unclear.
      document.getElementById('import-preview').innerHTML =
        "Got a response but couldn't parse it properly -- that's a bug on our end, not your photo. Try again.";
      console.error("vision.js returned unparsed output:", data.raw);
      return;
    }
    document.getElementById('import-preview').innerHTML =
      "Couldn't find a day-by-day meal plan in this photo.<br><br>" +
      "If this was a grocery list or a photo of your fridge, pantry, or counter, try <b>Scan What You Have</b> above instead " +
      "-- this feature is only for a written weekly meal plan (Monday breakfast, Monday lunch, etc.).";
    return;
  }
  importedRawPlan = days;
  let preview = '';
  days.forEach(d => {
    preview += `${d.day}
`;
    if (d.breakfast) preview += `  Breakfast: ${d.breakfast}
`;
    if (d.lunch) preview += `  Lunch: ${d.lunch}
`;
    if (d.dinner) preview += `  Dinner: ${d.dinner}
`;
    if (d.snack) preview += `  Snack: ${d.snack}
`;
    preview += '\n';
  });
  document.getElementById('import-preview').textContent = preview;
}

function importPlan() {
  if (!importedRawPlan) return;
  const dayNames = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
  const newPlan = [];
  for (let i = 0; i < 7; i++) {
    const match = importedRawPlan.find(d => d.day && d.day.toLowerCase() === dayNames[i]);
    if (match) {
      // SAFETY: imported days previously went straight into the plan with no diet
      // check at all — a photo of someone else's plan, a recipe book, or a mixed-
      // diet household's handwritten menu could inject meat/egg into a vegetarian/
      // vegan/jain user's week with nothing stopping it. Run each field through the
      // same dietFilter used everywhere else; if it's diet-incompatible, fall back
      // to a freshly generated (correctly filtered) pick for that meal instead of
      // silently keeping the unsafe imported one.
      const diet = profile.diet || "eggetarian";
      const safeField = (value, pool) => {
        if (!value) return value;
        // V01: an imported dish must pass the avoid list too, not just the diet.
        if (isEligible(value)) return value;
        const fallback = pool && pool.length ? pick(pool) : null;
        return fallback ? (fallback.name || fallback) : '';
      };
      const bPoolChk = getBfastPool(), lPoolChk = getLunchPool(), dPoolChk = getDinnerPool();
      newPlan.push({
        locked: false,
        bfastName: safeField(match.breakfast || '', bPoolChk),
        bfastProtein: 'custom',
        snack: (match.snack && isEligible(match.snack)) ? match.snack : '',
        lunch: safeField(match.lunch || '', lPoolChk),
        dinner: safeField(match.dinner || '', dPoolChk),
        dinnerProtein: 'custom',
        dinnerProteinG: 8,
        totalProtein: 0,
      });
      deriveDayNutrition(newPlan[newPlan.length-1], newPlan);
    } else {
      // Generate for missing days — protein-aware, same logic as generatePlan/regenDay
      const bPool = getBfastPool(), lPool = getLunchPool(), dPool = getDinnerPool();
      const b = pickDish(bPool), d = pickDish(dPool);
      const month = startDate.getMonth(); const fruits = FRUITS[month] || [];
      const day = { locked: false };
      if (profile.meals.includes('breakfast')) { day.bfastName = b.name; day.bfastProtein = b.protein; }
      const snack = makeSnack(fruits);
      if (profile.meals.includes('snack')) day.snack = snack;
      if (profile.meals.includes('dinner')) { day.dinner = d.name; day.dinnerProtein = d.protein; day.dinnerProteinG = d.proteinG; }

      if (profile.meals.includes('lunch')) {
        const bfastG = b.protein === "eggs" ? parseInt(profile.eggCount||3)*6 : (b.proteinG || PROTEIN_EST[b.protein] || 6);
        const dinnerG = d.proteinG || 0;
        let snackG = 4;
        if (profile.meals.includes('snack')) {
          const s = snack.toLowerCase();
          snackG = s.includes("peanut")||s.includes("nuts") ? 7 : s.includes("chana")||s.includes("chaat") ? 6 : s.includes("makhana") ? 5 : 4;
        } else snackG = 0;
        const dailyTarget = getEffectiveProteinTarget();
        const soFar = (profile.meals.includes('breakfast')?bfastG:0) + (profile.meals.includes('dinner')?dinnerG:0) + snackG;
        const gap = Math.max(dailyTarget - soFar, 0);
        const scored = lPool.map(item => {
          const nm = item?.name || item;
          return { nm, g: estimateLunchProtein(nm), weight: item?.weight || 1 };
        });
        let chosen;
        if (gap >= 20) {
          scored.sort((a,b2)=>b2.g-a.g);
          chosen = scored.slice(0, Math.max(1, Math.ceil(scored.length*0.4)))[Math.floor(Math.random()*Math.max(1,Math.ceil(scored.length*0.4)))];
        } else if (gap >= 8) {
          scored.sort((a,b2)=>b2.g-a.g);
          chosen = scored.slice(0, Math.max(1, Math.ceil(scored.length*0.65)))[Math.floor(Math.random()*Math.max(1,Math.ceil(scored.length*0.65)))];
        } else {
          const weighted=[];
          scored.forEach(s=>{for(let w=0;w<s.weight;w++)weighted.push(s);});
          chosen = weighted[Math.floor(Math.random()*weighted.length)] || scored[0];
        }
        day.lunch = chosen?.nm || "";
      }

      newPlan.push(day);
      deriveDayNutrition(day, newPlan);
    }
  }
  plan = newPlan;
  switchTab('plan');
  renderPlan();
  renderShopping();
  renderCook();
  savePlanState();
  toast('Plan imported! ✓');
}



// ═══════ NEVER SUGGEST ═══════
