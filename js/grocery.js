// Vaara — grocery.js
function getIngredientKey(dishName){
  if(!dishName) return null;
  const lower = dishName.toLowerCase();
  for(const key in INGREDIENT_LISTS){ if(lower.includes(key)) return key; }
  return null;
}

let extraShopItems = []; // items added from recipes, e.g. {name, from}
let extraShopChecked = {};

function addRecipeToGroceryList(dishName, btn){
  const key = getIngredientKey(dishName);
  if(!key){ if(btn) toast("No curated ingredient list yet for this dish"); return; }
  const items = INGREDIENT_LISTS[key];
  let added = 0;
  items.forEach(item=>{
    if(!extraShopItems.some(e=>e.name===item)){
      extraShopItems.push({name:item, from:dishName});
      added++;
    }
  });
  if(btn){ btn.textContent = "✓ Added to grocery list"; btn.style.opacity = "0.7"; btn.onclick=null; }
  toast(added>0 ? `Added ${added} ingredients to your grocery list ✓` : "Already in your grocery list");
  if(typeof renderShopping === 'function' && document.getElementById('shop-cats')) renderShopping();
}

function toggleExtraShopItem(name, label){
  extraShopChecked[name] = !extraShopChecked[name];
  label.querySelector(".si-name").classList.toggle("done", extraShopChecked[name]);
}

function clearExtraShopItems(){
  extraShopItems = [];
  extraShopChecked = {};
  if(typeof renderShopping === 'function') renderShopping();
}

