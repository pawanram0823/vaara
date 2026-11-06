// The communal meal helper, as a block that can sit inside another page (the shared rota).
// Same backend as /communal-meal.html: three menus that follow the school's rules, a check of
// the parent's own plan, and quantities for every child. window.VaaraMeal.mount(root, opts).
(function () {
  "use strict";
  var FN = "/.netlify/functions/communal-meal";
  var RULES = [
    "Strictly vegetarian: no meat, fish or egg.",
    "No sugar of any kind: refined, jaggery or honey. Fruit is fine.",
    "No refined flour (maida), and no pasta, noodles, pizza base, pav, bread or processed cheese.",
    "Nothing fried in oil: no puri, papad, boondi, bhujia, vada, pakoda or similar.",
    "No artificial colours or flavours.",
    "No raw salad in any form. Every vegetable is steamed or sauteed.",
    "No plastic containers. Groceries go in cloth or paper bags.",
    "Balanced and simple, without too many varieties. One variety of fruit only.",
    "Prefer unrefined oils: coconut, sesame, groundnut, ghee or mustard."
  ];
  var MSG = {
    api_call_failed: "The helper could not answer just now. Try again in a minute.",
    timeout: "That took too long. Try again.",
    too_long: "That was too long to answer. Try a shorter plan.",
    unreadable_reply: "I could not read the answer. Try again.",
    no_valid_menu: "None of the ideas followed the rules this time. Try again.",
    switched_off: "This is paused right now.",
    not_configured: "This is not switched on yet.",
    slow_down: "That is a lot of tries in an hour. Wait a bit and try again.",
    nothing_to_check: "Write your plan first.",
    need_kids: "Type how many children are eating first."
  };
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function track(name) { try { if (window.VaaraTrack) window.VaaraTrack(name); else if (window.umami && window.umami.track) window.umami.track(name); } catch (e) {} }
  function amt(a) { return a.amount + " " + (a.unit === "count" ? "" : a.unit); }
  function line(a) { return a.name + ": " + amt(a).trim(); }
  function post(body) {
    return fetch(FN, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); });
  }

  // Shows a problem and, next to it, one tap to tell Pawan about it (the parent sends the message).
  function problem(box, text, report) {
    box.textContent = text;
    if (text && report) { try { if (window.VaaraPing) window.VaaraPing("error", text); } catch (e) {} var a = el("a", "errlink", " Tell Pawan"); a.href = report(text); a.target = "_blank"; a.rel = "noopener"; a.onclick = function () { track("tell_pawan"); }; box.appendChild(a); }
  }

  function mount(root, opts) {
    opts = opts || {};
    root.textContent = "";
    var box = el("div", "mh");
    var loaded = false;

    // what is in season this month (filled in when the menus arrive)
    var season = el("div", "mh-season"); box.appendChild(season);

    // how many children: shown as a line, with a way to change it
    var kidsLine = el("div", "mh-kidsline");
    var kidsText = el("span", "", "");
    var kidsChange = el("button", "mh-link", "change"); kidsChange.type = "button";
    var kidsIn = el("input"); kidsIn.type = "text"; kidsIn.id = "mhKids"; kidsIn.setAttribute("inputmode", "numeric"); kidsIn.maxLength = 2; kidsIn.className = "mh-kids";
    kidsIn.setAttribute("aria-label", "Children eating");
    if (opts.kids >= 1 && opts.kids <= 80) kidsIn.value = String(opts.kids);
    function kids() { var n = parseInt(kidsIn.value, 10); return n >= 1 && n <= 80 ? n : 0; }
    function showKids() {
      var editing = !kids() || kidsLine.getAttribute("data-edit") === "1";
      kidsIn.hidden = !editing; kidsChange.hidden = editing;
      kidsText.textContent = editing ? "Children eating " : "Cooking for " + kids() + " children ";
    }
    kidsChange.onclick = function () { kidsLine.setAttribute("data-edit", "1"); showKids(); kidsIn.focus(); };
    kidsIn.oninput = function () { if (kids()) { errMenus.textContent = ""; } };
    kidsLine.appendChild(kidsText); kidsLine.appendChild(kidsIn); kidsLine.appendChild(kidsChange);
    box.appendChild(kidsLine);

    // three menus, then the chosen one with quantities
    var errMenus = el("div", "err"); errMenus.setAttribute("role", "alert");
    var menus = el("div", "mh-out");
    var more = el("button", "btn ghost small", "Show me three more"); more.type = "button"; more.hidden = true;
    var avoidD = el("details", "mh-avoid"); avoidD.appendChild(el("summary", "", "Sent something recently? Leave it out"));
    var avoid = el("input"); avoid.type = "text"; avoid.id = "mhAvoid"; avoid.maxLength = 120; avoid.placeholder = "For example: ragi dosa, lemon rice";
    avoid.setAttribute("aria-label", "Dishes sent recently");
    avoidD.appendChild(avoid);
    var lately = el("label", "mh-hint"); lately.style.display = "block"; lately.style.marginTop = "8px";
    var latelyBox = el("input"); latelyBox.type = "checkbox"; latelyBox.style.marginRight = "6px";
    lately.appendChild(latelyBox); lately.appendChild(document.createTextNode("Also leave out dishes the school had lately (optional)"));
    avoidD.appendChild(lately); avoidD.hidden = true;
    var recentEl = el("div", "mh-hint"); recentEl.hidden = true;
    box.appendChild(errMenus); box.appendChild(menus); box.appendChild(more); box.appendChild(avoidD); box.appendChild(recentEl);

    // already have a plan: check it
    var chk = el("details", "mh-check"); chk.appendChild(el("summary", "", "Already have a plan? Check it against the rules"));
    var planLbl = el("label", "", "Your plan, in your own words"); planLbl.setAttribute("for", "mhPlan");
    var plan = el("textarea"); plan.id = "mhPlan"; plan.maxLength = 3000; plan.placeholder = "For example: Ragi dosa with coconut chutney, pumpkin sambar, curd rice, one banana";
    var goCheck = el("button", "btn go block", "Check against the rules"); goCheck.type = "button";
    var errCheck = el("div", "err"); errCheck.setAttribute("role", "alert");
    var result = el("div", "mh-out");
    chk.appendChild(planLbl); chk.appendChild(plan); chk.appendChild(goCheck); chk.appendChild(errCheck); chk.appendChild(result);
    box.appendChild(chk);

    var rules = el("details", "mh-rules"); rules.appendChild(el("summary", "", "The school's rules every menu follows"));
    var ul = el("ul"); RULES.forEach(function (r) { ul.appendChild(el("li", "", r)); }); rules.appendChild(ul);
    rules.appendChild(el("div", "mh-hint", "From the school's communal meal guidelines and its update of 28 May 2026. This is a suggestion, not the school's approval. Amounts include a small spare."));
    box.appendChild(rules);
    root.appendChild(box);
    showKids();

    function copyText(t, done) {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { done(true); }, function () { done(false); });
      else done(false);
    }
    function copyBtn(text) {
      var b = el("button", "btn ghost small", "Copy this"); b.type = "button";
      b.onclick = function () { copyText(text, function (ok) { b.textContent = ok ? "Copied. Paste it into WhatsApp." : "Could not copy."; }); track("meal_copy"); };
      return b;
    }
    function dishList(items, withQty) {
      var u = el("ul", "mh-dishes");
      items.forEach(function (d) { var li = el("li", "", d.dish); if (withQty) li.appendChild(el("div", "mh-qty", d.ingredients.map(line).join(", "))); u.appendChild(li); });
      return u;
    }
    function shopBlock(shopping) {
      var b = el("div", "mh-shop"); b.appendChild(el("b", "", "Buy for " + kids() + " children"));
      b.appendChild(el("div", "mh-qty", shopping.map(line).join(", "))); return b;
    }
    function plainText(title, items, shopping) {
      var t = [title, ""];
      items.forEach(function (d) { t.push(d.dish + ": " + d.ingredients.map(line).join(", ")); });
      t.push("", "Groceries for " + kids() + " children:");
      shopping.forEach(function (s) { t.push("- " + line(s)); });
      return t.join("\n");
    }
    function cookLink(text) {
      var a = el("a", "btn block", "Send to my cook on WhatsApp");
      a.href = "https://wa.me/?text=" + encodeURIComponent(text); a.target = "_blank"; a.rel = "noopener";
      a.onclick = function () { track("meal_send_cook"); };
      return a;
    }
    var lastMenus = null;
    function showMenus(d) {
      lastMenus = d;
      menus.textContent = ""; more.hidden = false; avoidD.hidden = false;
      if (d.recent && d.recent.length) { recentEl.textContent = "Leaving out what the school had lately: " + d.recent.join(", ") + "."; recentEl.hidden = false; } else { recentEl.hidden = true; }
      if (d.season) {
        season.textContent = "";
        var names = (d.season.fruit || []).concat(d.season.veg || []);
        if (names.length) {
          season.appendChild(el("span", "mh-season-k", "In season now"));
          names.slice(0, 6).forEach(function (n) { season.appendChild(el("span", "mh-chip", n)); });
        }
      }
      d.menus.forEach(function (m, i) {
        var c = el("div", "mh-card"); c.appendChild(el("h4", "", "Menu " + (i + 1)));
        c.appendChild(dishList(m.items, false));
        c.appendChild(el("div", "mh-ok", "Follows the school's rules"));
        var pick = el("button", "btn go block", "Choose this menu"); pick.type = "button";
        pick.onclick = function () { choose(m); };
        c.appendChild(pick);
        menus.appendChild(c);
      });
    }
    function choose(m) {
      track("meal_choose");
      menus.textContent = ""; more.hidden = true; avoidD.hidden = true; recentEl.hidden = true;
      var c = el("div", "mh-card mh-chosen"); c.appendChild(el("h4", "", "Your menu"));
      c.appendChild(el("div", "mh-ok", "Follows the school's rules"));
      c.appendChild(dishList(m.items, true)); c.appendChild(shopBlock(m.shopping));
      var text = plainText("Communal meal menu", m.items, m.shopping);
      c.appendChild(cookLink(text)); c.appendChild(copyBtn(text));
      var back = el("button", "mh-link", "Pick a different menu"); back.type = "button";
      back.onclick = function () { if (lastMenus) showMenus(lastMenus); };
      c.appendChild(back);
      menus.appendChild(c);
      try { c.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
    }
    function showResult(d) {
      result.textContent = "";
      result.appendChild(el("div", "mh-verdict " + (d.ok ? "ok" : "bad"), d.ok ? "This follows the rules I checked." : d.issues.length + (d.issues.length === 1 ? " thing" : " things") + " to fix before it goes."));
      d.issues.forEach(function (i) {
        var x = el("div", "mh-issue"); x.appendChild(el("b", "", (i.dish ? i.dish + ": " : "") + i.problem));
        if (i.fix) x.appendChild(el("small", "", "Try: " + i.fix));
        x.appendChild(el("small", "", i.rule)); result.appendChild(x);
      });
      if (d.summary && d.ok) result.appendChild(el("div", "mh-hint", d.summary));
      if (d.items && d.items.length) {
        var c = el("div", "mh-card"); c.appendChild(el("h4", "", "Quantities"));
        c.appendChild(dishList(d.items, true)); c.appendChild(shopBlock(d.shopping)); c.appendChild(copyBtn(plainText("Communal meal plan", d.items, d.shopping)));
        result.appendChild(c);
      }
    }
    function run(btn, errEl, body, ok, busy) {
      btn.disabled = true; var old = btn.textContent; btn.textContent = busy;
      post(body).then(function (d) { btn.disabled = false; btn.textContent = old; problem(errEl, d && d.error ? (MSG[d.error] || "Something went wrong. Try again.") : "", opts.report); if (!d.error) ok(d); })
        .catch(function () { btn.disabled = false; btn.textContent = old; problem(errEl, "Could not reach the helper. Check your connection.", opts.report); });
    }
    function fetchMenus(btn) {
      if (!kids()) { errMenus.textContent = MSG.need_kids; showKids(); kidsIn.focus(); return; }
      errMenus.textContent = ""; track("meal_suggest");
      var body = { mode: "suggest", kids: kids(), avoid: avoid.value.split(",").map(function (s) { return s.trim(); }).filter(Boolean) };
      if (latelyBox.checked) body.useRecent = true;
      if (opts.month) body.month = opts.month;
      if (!btn) { menus.textContent = ""; menus.appendChild(el("div", "mh-hint", "Finding menus for this season...")); }
      var b = btn || { disabled: false, textContent: "" };
      b.disabled = true; var old = b.textContent; if (btn) b.textContent = "Picking menus...";
      post(body).then(function (d) {
        b.disabled = false; if (btn) b.textContent = old;
        if (d && d.error) { menus.textContent = ""; problem(errMenus, MSG[d.error] || "Something went wrong. Try again.", opts.report); loaded = false; return; }
        showMenus(d);
      }).catch(function () { b.disabled = false; if (btn) b.textContent = old; menus.textContent = ""; loaded = false; problem(errMenus, "Could not reach the helper. Check your connection.", opts.report); });
    }
    more.onclick = function () { fetchMenus(more); };
    goCheck.onclick = function () {
      var p = plan.value.trim();
      if (!p) { errCheck.textContent = MSG.nothing_to_check; return; }
      if (!kids()) { errCheck.textContent = MSG.need_kids; showKids(); kidsIn.focus(); return; }
      errCheck.textContent = ""; track("meal_check");
      run(goCheck, errCheck, { mode: "check", kids: kids(), plan: p }, showResult, "Checking. This can take half a minute.");
    };
    // The menus load the first time the panel is opened, not before.
    return { load: function () { if (loaded) return; loaded = true; fetchMenus(null); } };
  }
  window.VaaraMeal = { mount: mount };
})();
