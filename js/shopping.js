// Vaara — shopping.js
// ═══════ SHOPPING ═══════
function renderShopping(){
  shopChecked=loadShopChecked();
  const month=startDate.getMonth();
  const seasonal=getSeasonal(profile.city,month);
  const fruits=FRUITS[month]||[];
  const vegs=new Set(["tomato","onion","curry leaves","coriander"]);
  const prot=new Set();const stap=new Set(["oil","salt","curd"]);const frt=new Set(fruits.slice(0,5));
  plan.forEach(d=>{
    if(!d)return;
    // Normalized through PROTEIN_SHOP_NAME (see definition above) instead of
    // adding the raw internal code -- this is what stops "dal"/"moong dal"
    // and "soya"/"soya chunks" showing up as separate lines, and keeps
    // non-purchasable codes ("mixed veg", "custom") out of the list entirely.
    addProteinFromCode(d.bfastProtein,prot);
    addProteinFromCode(d.dinnerProtein,prot);
    // Protein top-ups (see PROTEIN_ADDON_SHOP_NAME above) -- re-check isAllowed
    // here too, same defense-in-depth as addProteinFromCode, since an avoid
    // term added after the plan was generated shouldn't still show up on the
    // shopping list even if it's already sitting in an old plan's add-ons.
    (d.proteinAddOns||[]).forEach(a=>{
      const shopName = PROTEIN_ADDON_SHOP_NAME[a.name];
      if(shopName && isAllowed(shopName, a.name)) prot.add(shopName);
    });
    if(d.bfastProtein==="oats/milk"||d.bfastProtein==="oats")stap.add("oats");
    const all=((d.lunch||"")+" "+(d.dinner||"")).toLowerCase();
    seasonal.forEach(v=>{if(all.includes(v))vegs.add(v);});
    if(all.includes("rice"))stap.add("rice");
    if(all.includes("roti")||all.includes("chapati")||all.includes("paratha"))stap.add("atta");
    if(all.includes("dosa")||all.includes("idli")){stap.add("urad dal");stap.add("idli rice");}
    if(all.includes("bread"))stap.add("bread");
    if(all.includes("moong"))prot.add("moong dal");
    if(all.includes("chana")||all.includes("channa"))prot.add("channa");
    if(all.includes("rajma"))prot.add("rajma");
    if(all.includes("paneer"))prot.add("paneer");
    if(all.includes("soya")||all.includes("soy"))prot.add("soya chunks");
  });
  const localItems=new Set(seasonal.slice(0,5));
  const basics=new Set(["ginger","garlic","green chilies","mustard seeds","cumin seeds","turmeric powder"]);
  // V01: the built-in defaults (onion, garlic, curd...) went onto every list
  // regardless of diet. Each item now passes the same eligibility check.
  const okItems=set=>[...set].filter(i=>isEligible(i)).sort();
  const cats=[
    {title:"🥦 Vegetables",items:okItems(vegs)},
    {title:"🧄 Weekly Basics",items:okItems(basics)},
    {title:"💪 Proteins",items:okItems(prot)},
    {title:"🍊 Fruits",items:okItems(frt)},
    {title:"🫙 Staples",items:okItems(stap)},
  ];
  let html="";
  cats.forEach(cat=>{
    html+=`<div><div class="shop-cat">${cat.title}</div>`;
    cat.items.forEach(item=>{
      const k=item,chk=shopChecked[k]||false,isLocal=localItems.has(item);
      const isIndia = !isUS();
      // BigBasket: /ss/{query}/ is their real, current search URL — verified
      // live. The old /ps/?q= pattern was stale and likely never resolved to
      // real results, which is what made this "broken."
      // Instacart REMOVED entirely, deliberately — there is no public
      // universal Instacart search link (their docs confirm search only
      // works inside a store you've already picked), so the only honest
      // options were a fake search link or a homepage link that does
      // nothing useful. Pawan chose neither: no per-item link for non-India
      // users at all, rather than a button that doesn't earn its place. If
      // this gets built properly later, it needs Instacart's real Developer
      // Platform API (API key + retailer_slug) — see ARCHITECTURE.md.
      // Three platforms, same tap-to-search pattern, all verified live search
      // URLs (not cart APIs — none of the three publicly support cart
      // prefill for third-party sites). User still taps "add to cart"
      // themselves on the platform; this just kills the search-typing step.
      const q = encodeURIComponent(item);
      const shopLinks = isIndia ? [
        { url: `https://www.bigbasket.com/ss/${q}/`, label: "BB↗" },
        { url: `https://blinkit.com/s/?q=${q}`, label: "Blinkit↗" },
        { url: `https://www.zeptonow.com/search?query=${q}`, label: "Zepto↗" },
      ] : [];
      const sub = getSubstitution(item);
      const qty=getQty(item);
      html+=`<div class="si">
        <label class="si-left" onclick="toggleShopItem('${k}',this)">
          <input type="checkbox" ${chk?"checked":""}>
          <span class="si-name${chk?" done":""}">${item}</span>
        </label>
        <div class="si-right">
          ${qty?`<span class="si-qty">${qty}</span>`:""}
          ${isLocal?`<span class="si-local">local</span>`:""}
          <span class="shop-links">${shopLinks.map(l=>`<a class="bb-link" href="${l.url}" target="_blank">${l.label}</a>`).join("")}</span>
        </div>
      </div>
      ${sub?`<div style="font-size:11px;color:#1D4ED8;padding:2px 4px 6px 24px">🔄 ${sub}</div>`:""}`;

    });
    html+="</div>";
  });
  if(extraShopItems.length>0){
    html+=`<div><div class="shop-cat">🎥 From Recipes <span onclick="clearExtraShopItems()" style="font-weight:400;font-size:11px;color:var(--ink-faint);cursor:pointer;margin-left:8px">clear</span></div>`;
    extraShopItems.forEach(e=>{
      const chk=extraShopChecked[e.name]||false;
      html+=`<div class="si">
        <label class="si-left" onclick="toggleExtraShopItem('${e.name.replace(/'/g,"\\'")}',this)">
          <input type="checkbox" ${chk?"checked":""}>
          <span class="si-name${chk?" done":""}">${e.name}</span>
        </label>
        <div class="si-right"><span style="font-size:10px;color:var(--ink-faint)">from ${e.from}</span></div>
      </div>`;
    });
    html+="</div>";
  }
  const weeeTip = isUS() ? `<div style="font-size:12px;color:var(--ink-soft);background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;padding:10px 12px;margin-bottom:12px">💡 Other options: <a href="https://www.sayweee.com/en" target="_blank" style="color:#1D4ED8;font-weight:700;text-decoration:none">Weee!↗</a> · <a href="https://www.walmart.com/plus" target="_blank" style="color:#1D4ED8;font-weight:700;text-decoration:none">Walmart+↗</a> · <a href="https://www.amazon.com/grocery" target="_blank" style="color:#1D4ED8;font-weight:700;text-decoration:none">Amazon Fresh↗</a></div>` : "";
  document.getElementById("shop-grid").innerHTML=weeeTip+html;
  const shopHeadEl = document.getElementById("shop-head");
  if(shopHeadEl) shopHeadEl.textContent = profile.pantryStockup==="yes" ? "Your Sunday Stock-Up List" : "This Week's Shopping";
}

function toggleShopItem(key,label){
  shopChecked[key]=!shopChecked[key];
  label.querySelector(".si-name").classList.toggle("done",shopChecked[key]);
  saveShopChecked();
}

