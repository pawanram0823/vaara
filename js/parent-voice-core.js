"use strict";
// Parent planner voice: the answer engine. No server, no AI, no guessing.
// It reads the dates already on the class page and answers only from them. Anything it cannot read from the page
// gets "I don't have that", and questions about other families get a polite no.
// answer(question, ctx) -> { kind: "answer" | "unknown" | "private", text, actions: [{ id, label, arg }] }
// ctx = { today: "YYYY-MM-DD", className, mine: [child names], days: [{ date, child, meals, groceries, swapped, prev }],
//         events: [{ date, title, type, half, tentative, note, lastDay }], standups: [{ kind, date, slots: [{ name, start, label }] }],
//         proposals: [{ pid, aDate, aChild, bDate, bChild }] }
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.VaaraVoice = factory();
})(typeof self !== "undefined" ? self : this, function () {
  var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MONLONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var WDNAMES = [/^sun/, /^mon/, /^tue/, /^wed/, /^thu/, /^fri/, /^sat/];

  function p(iso) { var a = iso.split("-"); return new Date(Date.UTC(+a[0], +a[1] - 1, +a[2])); }
  function iso(d) { return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0"); }
  function add(s, n) { var d = p(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); }
  function dow(s) { return p(s).getUTCDay(); }
  function pretty(s) { var d = p(s); return WD[d.getUTCDay()] + " " + d.getUTCDate() + " " + MON[d.getUTCMonth()]; }
  function diff(a, b) { return Math.round((p(b) - p(a)) / 86400000); }
  function first(n) { return String(n || "").trim().split(/\s+/)[0]; }
  function when(today, s) { var n = diff(today, s); return n === 0 ? "today" : n === 1 ? "tomorrow" : "in " + n + " days"; }

  var NOT_THERE = "I don't have that. Please ask the class teacher or the school office.";

  function clean(t) { return String(t || "").replace(/\s*[-\u2013]\s*(half day|holiday) for (the )?(children|kids)\s*$/i, "").replace(/\s+/g, " ").trim(); }
  function isHalf(e) { return !!(e && (e.half || e.type === "halfday")); }
  function isHoliday(e) { return !!(e && e.type === "holiday"); }
  function label(e) { return clean(e.title) + (e.tentative ? " (date may change)" : ""); }

  function sortedEvents(ctx) { return (ctx.events || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }); }
  function eventsOn(ctx, d) { return (ctx.events || []).filter(function (e) { return e.date === d; }); }
  function holidayOn(ctx, d) { return eventsOn(ctx, d).filter(isHoliday)[0] || null; }
  // Runs of the same holiday on nearby days become one: Christmas holidays, summer vacation.
  function runs(list) {
    var out = [];
    list.forEach(function (e) {
      var last = out[out.length - 1];
      if (last && last.e.title === e.title && last.e.type === e.type && diff(last.end, e.date) <= 3) last.end = e.date;
      else out.push({ e: e, start: e.date, end: e.date });
    });
    return out;
  }
  function holidayRuns(ctx) { return runs(sortedEvents(ctx).filter(isHoliday)); }
  function isSchoolDay(ctx, d) { var w = dow(d); return w !== 0 && w !== 6 && !holidayOn(ctx, d); }
  function lastSchoolDayBefore(ctx, d) { var x = add(d, -1), n = 0; while (!isSchoolDay(ctx, x) && n++ < 40) x = add(x, -1); return x; }
  function firstSchoolDayAfter(ctx, d) { var x = add(d, 1), n = 0; while (!isSchoolDay(ctx, x) && n++ < 40) x = add(x, 1); return x; }
  function range(r) { return r.end === r.start ? pretty(r.start) : pretty(r.start) + " to " + pretty(r.end); }

  // ---- reading the question ----
  function norm(q) {
    var t = String(q || "").toLowerCase().replace(/[\u2018\u2019']/g, "").replace(/\btmrw\b|\btomorow\b|\btomorrow's\b/g, "tomorrow").replace(/\bstand ?ups?\b/g, "stand-up").replace(/\bhalf-?day\b/g, "half day")
      .replace(/[^a-z0-9\- ]+/g, " ").replace(/\s+/g, " ");
    return " " + syn(" " + t + " ").trim() + " ";
  }
  // Different words parents use for the same thing, folded to the words the rules below look for.
  function syn(q) {
    return q
      .replace(/\b(early (pick ?up|dismissal|finish|release|leave)|picked up early|pick up early|finish(es)? early|pick (her|him|them|anagha|kids|children) up early|go(es)? home at 11 ?30|11 ?30|short day|school ends early|ends early|leave early)\b/g, "half day")
      .replace(/\b(days? off|day off|school (is |be |will be |gets |get )?closed|closed on|(are|is) (we|they|the kids|school|anagha) off|school off|off next|closure|school shut|leave days?|next leave)\b/g, " holiday ")
      .replace(/\b(go back|goes back|come back|back at school|back to class|class(es)? (start|begin|resume|open)s? again|first day back|school is back|when is school back|(starting|beginning|resuming|opening) again|open again)\b/g, " reopen ")
      .replace(/(summer )?\bvacations?\b/g, function (m, sm) { return sm ? m : " holiday "; })
      .replace(/\b(functions?|programmes?|programs?|activity|activities|celebrations?|concerts?|shows?)\b/g, " event ")
      .replace(/\b(food|tiffin for the class|dishes|cooking day|cook for the (class|kids|children))\b/g, " meal ")
      .replace(/\b(meet|meeting|see|speak to|talk to) (with )?(the |my childs |my |her |his |\w+s )?(class )?teachers?\b/g, " ptm ")
      .replace(/\bparents? ?(teachers?|meet(ing)?s?|conference)\b/g, " ptm ")
      .replace(/\b(not working|problem|issue|bug|broken|doesnt work|does not work|error)\b/g, " feedback ")
      .replace(/\s+/g, " ");
  }
  function parseDate(q, today) {
    if (/\bday after tomorrow\b/.test(q)) return add(today, 2);
    if (/\btomorrow\b/.test(q)) return add(today, 1);
    if (/\btoday\b|\btonight\b/.test(q)) return today;
    var m = /\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.exec(q)
      || null;
    var day, mon;
    if (m) { day = +m[1]; mon = MON.map(function (x) { return x.toLowerCase(); }).indexOf(m[2]); }
    else {
      var m2 = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/.exec(q);
      if (m2) { day = +m2[2]; mon = MON.map(function (x) { return x.toLowerCase(); }).indexOf(m2[1]); }
    }
    if (day && mon >= 0 && day >= 1 && day <= 31) {
      var y = +today.slice(0, 4), cand = y + "-" + String(mon + 1).padStart(2, "0") + "-" + String(day).padStart(2, "0");
      if (cand < today) cand = (y + 1) + cand.slice(4);
      return cand;
    }
    var w = /\b(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)[a-z]*day\b|\b(sun|mon|tue|wed|thu|fri|sat)\b/.exec(q);
    if (w) {
      var key = (w[1] || w[2]), idx = -1;
      WDNAMES.forEach(function (re, i) { if (re.test(key)) idx = i; });
      if (idx >= 0) { var t = today, n = 0; while (dow(t) !== idx && n++ < 8) t = add(t, 1); return t; }
    }
    return null;
  }
  function parseMonth(q, today) {
    if (/\bthis month\b/.test(q)) return +today.slice(5, 7) - 1;
    if (/\bnext month\b/.test(q)) return (+today.slice(5, 7)) % 12;
    var m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.exec(q);
    return m ? MON.map(function (x) { return x.toLowerCase(); }).indexOf(m[1]) : -1;
  }

  // Names a parent might say, matched against the school's own titles.
  var NAMED = [
    ["Republic Day", /\brepublic\b/, /republic/i], ["Independence Day", /\bindependence\b/, /independence/i],
    ["Good Friday", /\bgood friday\b/, /good friday/i], ["Makara Sankranti", /\bsankranti\b|\bmakara\b|\bpongal\b/, /sankranti|pongal/i],
    ["Ugadi", /\bugadi\b/, /ugadi/i], ["Ramzan Id", /\bramzan\b|\beid\b|\bramadan\b/, /ramzan|\bid\b|eid/i],
    ["Maha Shivaratri", /\bshivaratri\b|\bshivratri\b/, /shivaratri/i], ["May Day", /\bmay day\b|\blabou?r day\b/, /may day|labou?r/i],
    ["Christmas", /\bchristmas\b|\bxmas\b/, /christmas/i], ["Diwali", /\bdiwali\b|\bdeepavali\b/, /diwali|deepavali/i],
    ["Summer vacation", /\bsummer (vacation|holidays?|break)\b|\bvacation\b/, /summer vacation/i],
    ["The class photo", /\bphoto\b/, /photo/i], ["Extended family day", /\bextended family\b|\bcare ?takers?\b/, /care ?takers|extended family/i],
    ["The summer gathering", /\bgathering\b/, /gathering/i], ["Community Service Day", /\bcommunity service\b/, /community service/i],
    ["School reopening", /\breopen/, /reopens/i]
  ];

  function nextOfType(ctx, fn) { return sortedEvents(ctx).filter(function (e) { return e.date >= ctx.today && fn(e); })[0] || null; }
  function myDays(ctx) {
    var mine = (ctx.mine || []).map(function (n) { return String(n).toLowerCase(); });
    return (ctx.days || []).filter(function (d) { return d.date >= ctx.today && mine.indexOf(String(d.child).toLowerCase()) >= 0; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  }
  function A(text, actions) { return { kind: "answer", text: text, actions: actions || [] }; }
  function U(text) { return { kind: "unknown", text: text || NOT_THERE, actions: [] }; }
  var needDetail = /\b(what time|which time|timing|timings|time is|time of|start time|end time|where|venue|place|online|in person|how long|cost|price|fee|fees|dress|bring)\b/;

  function schoolStatus(ctx, d) {
    var evs = eventsOn(ctx, d), pr = pretty(d), hol = evs.filter(isHoliday)[0], half = evs.filter(isHalf)[0];
    if (hol) {
      var r = holidayRuns(ctx).filter(function (x) { return x.start <= d && x.end >= d; })[0];
      var back = firstSchoolDayAfter(ctx, r ? r.end : d);
      return "No school on " + pr + ": " + clean(hol.title) + ". School is back on " + pretty(back) + ".";
    }
    var w = dow(d);
    if (w === 0) return "No school on " + pr + ", it is a Sunday.";
    if (w === 6) return evs.length ? pr + " is a Saturday. On the school dates: " + evs.map(label).join("; ") + "." : pr + " is a Saturday. I don't see anything on the school dates for it.";
    if (half) return "Yes, school on " + pr + ", but it is a half day (" + label(half) + "). Pick up is at 11:30.";
    var extra = evs.filter(function (e) { return !isHoliday(e) && !isHalf(e); });
    return "Yes, there is school on " + pr + (extra.length ? ". Also: " + extra.map(label).join("; ") : "") + ".";
  }

  function answer(question, ctx) {
    var q = norm(question), today = ctx.today, mineName = (ctx.mine || []).length > 1 ? "your children" : "your child";
    if (!q.trim()) return U("I did not catch that. Please try again.");

    // Other families' details: never.
    if (/\b(who|which (other )?(famil\w*|kids?|child|parents?|mothers?|fathers?)|whose)\b.*\b(swapp\w*|attend\w*|going|coming|bringing|brought|asked|requested|turn|meal|lunch|cooking|cooks|brings|has the|have the)/.test(q) || /\b(last week|last time|yesterday)s? (meal|lunch)|what did .* (bring|make|cook|send)|other (families|parents)/.test(q))
      return { kind: "private", text: "I can only answer about your own family. I do not share other families' details.", actions: [] };

    // Privacy, free, how to use, language, family admin
    if (/\b(safe|private|privacy|secure|who can see|see my name|my data|my childs (info|information|details)|who (can |all )?(see|sees|view|views|access|accesses)\b|(store|keep|save|collect|share|sell) (my|our|the|your)? ?(phone|number|data|info|name|email|photos?|details)|what (data|information|details|info) (do|does) (you|this|it|the page) (keep|store|collect|save|have|take))\b/.test(q)) return A("Only first names and meal days are kept. No surnames, photos, phone numbers or emails. Search engines are told not to list this page.", [{ id: "privacy", label: "Read how it stays private" }]);
    if ((/\bfree( of charge)?\b|\bany cost\b|\bsubscription\b|\bcosts?\b/.test(q) && !/\b(slots?|stand-up|observation|time|day|days|week|cook)\b/.test(q)) || /\b(is this free|does it cost|how much does (this|it) cost|any charge|free to use|(have|need|must) to pay|any payment|pay anything|pay for this|charge)\b/.test(q) && !/meal|cook|grocer/.test(q)) return A("Yes, it is free for parents. There is no sign-up and no ads.");
    if (/\b(how (do i|to) use|how does (this|it) work|what can (you|this)|what is this|help me use|how do i start|get started)\b/.test(q)) return A("Tap your child's name once. Then you see your meal day, the next school dates, and you can swap a day or turn on reminders. You can also ask me about dates.");
    if (/\b(which|what) language|\bhindi\b|\bkannada\b|\btamil\b|\bmalayalam\b/.test(q)) return A("For now I understand English. More languages are planned.");
    if (/\b(add|another|second|other|2nd|two|2) (child|children|kids?|daughters?|sons?)\b|\badd my (child|kid|son|daughter)\b|\bmy (son|daughter) too\b|\b(son|daughter) also\b|\bhave two\b/.test(q)) return A("Tap \"+ another child\" next to your child's name, then tap the second name.", [{ id: "addChild", label: "Add another child" }]);
    if (/\b(change|wrong|switch)\b.*\b(class|child)\b|\bmy childs? class\b/.test(q)) return A("Tap \"change\" next to your child's name to pick again. To look at the other class, use the link to the other class on this page.", [{ id: "changeChild", label: "Change my child" }]);
    if (/\b(tell|message|write to|report to|contact|email|call|complain to)\s+(you|pawan|the team|the developers?)\b|\bsomething (is )?wrong\b|\bfeedback\b/.test(q)) return A("You can write to Pawan from the bottom of this page. He replies within a day.", [{ id: "feedback", label: "Write to Pawan" }]);
    if (/\b(share|send|forward|show)\b.*\b(husband|wife|spouse|partner|family|someone|friend|mother|father|mom|dad|grandma|grandmother|nanny|cook|maid|driver)\b|\bshare (this|the) (page|calendar|schedule|link)\b|\bcopy (the )?link\b/.test(q)) return A("Tap \"Copy link\" and send it on WhatsApp. They will see the same page.", [{ id: "shareLink", label: "Copy the link" }]);

    // Reminders
    if ((/\bremind|reminders?\b|\bnotif|\balerts?\b/.test(q) || /\b(message|msg|ping|whatsapp|sms|text) (me )?.*\b(before|ahead|day before|evening before)\b|\bget a (message|msg|ping)\b/.test(q)) && !(/\b(half day|holidays?|meal|lunch|cook\w*|ptm|stand-up|observation|events?|outing)\b/.test(q) && /\b(when|which|what|next|how many|how long)\b/.test(q))) {
      if (/\b(stop|off|turn off|cancel|disable|unsubscribe|no more|no longer|anymore|dont want|do not want|not want)\b/.test(q)) return A("Open the reminders card, then Settings, then \"Turn off reminders\".", [{ id: "reminders", label: "Open reminders" }]);
      if (/\b(why did i get|why am i getting)\b/.test(q)) return A("You asked for reminders. Each message names the school date or meal day it is about, and it comes the evening before.", [{ id: "reminders", label: "Open reminders" }]);
      return A("Turn on reminders and you get one message the evening before your meal day, half days, holidays, your stand-up or observation, PTMs and class events. You can change the time and how many days before.", [{ id: "reminders", label: "Open reminders" }]);
    }

    // Swap
    if (/\bswap|exchange|trade (my|the|our) day|cant make|cannot make|cant (send|bring|make|do|manage|cook)|give (my|our) (meal )?(day|turn)|someone else|another (parent|family|mom|mother)|someone take my|(change|move|shift|reschedule) (my|our|the) (meal )?(day|turn)|different day|another day|take my turn\b/.test(q)) {
      var mine = myDays(ctx), props = (ctx.proposals || []);
      var pend = mine.length && props.filter(function (x) { return x.aDate === mine[0].date || x.bDate === mine[0].date; })[0];
      if (/\b(has anyone|did anyone|any reply|any answer|answered|accepted|status|waiting)\b/.test(q)) {
        if (!(ctx.mine || []).length) return A("Tap your child's name first, then I can look at your swap.");
        var any = props.filter(function (x) { return (ctx.mine || []).some(function (m) { return String(m).toLowerCase() === String(x.aChild).toLowerCase(); }); })[0];
        return any ? A("Your swap request for " + pretty(any.aDate) + " is waiting for " + first(any.bChild) + "'s family to answer.", [{ id: "openDay", label: "Open my day", arg: any.aDate }]) : A("You have no swap waiting for an answer.");
      }
      if (!(ctx.mine || []).length) return A("Tap your child's name first. Then you can swap your meal day with another family on the page.");
      if (!mine.length) return A("You have no upcoming meal day to swap.");
      if (pend) return A("You already asked to swap " + pretty(mine[0].date) + ". It is waiting for the other family to accept.", [{ id: "openDay", label: "Open my day", arg: mine[0].date }]);
      return A("Yes. Your next meal day is " + pretty(mine[0].date) + ". Tap Swap, pick the day you want, and the other family gets the request.", [{ id: "swap", label: "Swap my day", arg: mine[0].date }]);
    }

    // My meal day and what to bring
    if (/\b((lunch|meal|food) (at|in) school|what is for lunch|lunch menu|canteen|tiffin|lunch ?box|snacks?|fee|fees|bus|transport|uniform|homework|syllabus|teachers? (phone|number|email))\b/.test(q)) return U();
    var asksMeal = /\b(feed|duty|cook\w*|communal|meal|lunch|my turn|my day|my childs? day|brings? the meal|cook)\b/.test(q);
    var asksGroc = /\b(grocer\w*|shopping list|what (all |else )?(do|should|must|can|shall) i (need to |have to |want to )?(buy|bring|send|cook|make|prepare)|what i (need|have) to (buy|bring|send|cook|make)|what (items|things|stuff|ingredients|food|groceries) (do|should|must) i|what (items|things|groceries) .*\b(asked|want|wants|need|needs|required|requires)\b|(need|have|want) to (get|buy|bring|cook|prepare|make) for|what to prepare|to prepare\b|what (does|do|did) .* (want|ask|expect) me to (bring|send|cook|make|buy)|what to (bring|cook|buy|make|send)|ingredients?|list)\b/.test(q);
    if (asksMeal || asksGroc) {
      if (!(ctx.mine || []).length) return A("Tap your child's name first. Then I can tell you your meal day and what to bring.");
      var md = myDays(ctx);
      if (/\b(this month|in (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/.test(q) && !asksGroc) {
        var mo = parseMonth(q, today), inMonth = md.filter(function (d) { return +d.date.slice(5, 7) - 1 === mo; });
        return inMonth.length ? A("Your meal " + (inMonth.length > 1 ? "days in " : "day in ") + MONLONG[mo] + ": " + inMonth.map(function (d) { return pretty(d.date); }).join(", ") + ".") : A("You have no meal day in " + MONLONG[mo] + " on this schedule." + (md.length ? " Your next one is " + pretty(md[0].date) + ", " + when(today, md[0].date) + "." : ""));
      }
      if (!md.length) return A("You have no upcoming meal day on this schedule. It will show here when the school shares the next one.");
      var d = md[0], n = diff(today, d.date);
      if (asksGroc || /\b(bring|buy|quantit|how much|menu|vegetarian|without|onion|garlic|nuts?|allerg|twenty|\d+ (children|kids))\b/.test(q)) {
        var items = String(d.groceries || "").split(/[,;\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
        var head = "Your next meal day is " + pretty(d.date) + (d.meals ? " for " + d.meals + " children" : "") + ". ";
        if (/\bwhatsapp\b|\b(send|share) (the |a |my )?(grocery |shopping )?list\b/.test(q)) return A(head + "Open your day and tap Send grocery list on WhatsApp. You can send it to the cook or to someone at home.", [{ id: "openDay", label: "Open my day", arg: d.date }]);
        if (/\b(without|no |allerg|nuts?|onion|garlic|jain|menu|recipe|quantit|how much|twenty|\d+ (children|kids))/.test(q)) return A(head + "The \"What to cook\" card on this page makes a menu that follows the school's rules, with quantities for the class. It can leave things out.", [{ id: "planCard", label: "Open What to cook" }]);
        return items.length ? A(head + "The school's list for you: " + items.join(", ") + ".", [{ id: "openDay", label: "Open my day", arg: d.date }]) : A(head + "The school has not listed groceries for it yet.", [{ id: "openDay", label: "Open my day", arg: d.date }]);
      }
      return A("Your next meal day is " + pretty(d.date) + ", " + when(today, d.date) + (d.swapped ? " (swapped)" : "") + ".", [{ id: "openDay", label: "Open my day", arg: d.date }]);
    }

    // Stand-up and parent observation (read live from the school's sheets)
    if (/\bstand-up\b|\bobservation\b/.test(q)) {
      var kind = /\bobservation\b/.test(q) ? "observation" : "standup", kn = kind === "observation" ? "parent observation" : "stand-up";
      if (needDetail.test(q)) return A("I can tell you the date, but I don't have details like what to prepare or how long it runs. Please ask the class teacher.");
      if (!(ctx.mine || []).length) return A("Tap your child's name first. Then I can find your " + kn + ".");
      var names = (ctx.mine || []).map(function (n) { return first(n).toLowerCase(); }), found = null;
      (ctx.standups || []).forEach(function (e) { if (e.kind !== kind || e.date < today) return; (e.slots || []).forEach(function (s) { if (!found && s.name && names.indexOf(first(s.name).toLowerCase()) >= 0 && String(s.name).length) found = { e: e, s: s }; }); });
      if (/\b(free|open|available|left|slots?)\b/.test(q)) {
        var open = (ctx.standups || []).filter(function (e) { return e.kind === kind && e.date >= today && (e.slots || []).some(function (s) { return !s.name; }); }).map(function (e) { return pretty(e.date); });
        return open.length ? A("Free " + kn + " slots are on: " + open.slice(0, 5).join(", ") + ". Open the sheet to sign up.", [{ id: "standups", label: "Open stand-ups" }]) : A("I do not see a free " + kn + " slot right now.", [{ id: "standups", label: "Open stand-ups" }]);
      }
      if (found) return A("Your " + kn + " is on " + pretty(found.e.date) + (found.s.start ? " at " + found.s.start : "") + ", " + when(today, found.e.date) + ".", [{ id: "standups", label: "Open stand-ups" }]);
      return A("I do not see a " + kn + " for " + mineName + " yet. The school's sheet may not have it.", [{ id: "standups", label: "Open stand-ups" }]);
    }

    // Half days
    if (/\bhalf[- ]?days?\b/.test(q) || /\bearly (pick|dismiss|finish)|\bpick ?up time\b|\bwhat time (do|does) (the )?(children|kids|school) (finish|end|leave)\b/.test(q)) {
      var dd = parseDate(q, today);
      if (dd) { var ev = eventsOn(ctx, dd).filter(isHalf)[0]; return ev ? A(pretty(dd) + " is a half day (" + label(ev) + "). Pick up is at 11:30.") : A("I do not see a half day on " + pretty(dd) + ".", []); }
      if (/\b(why|reason|what is)\b/.test(q)) { var nx = nextOfType(ctx, isHalf); return nx ? A("The next half day, " + pretty(nx.date) + ", is " + label(nx) + ".") : A("I do not see a half day coming up."); }
      if (/\b(how many|left|remaining)\b/.test(q)) { var hl = sortedEvents(ctx).filter(function (e) { return e.date >= today && isHalf(e); }); return A(hl.length ? "There " + (hl.length === 1 ? "is 1 half day" : "are " + hl.length + " half days") + " left on the school dates: " + hl.map(function (e) { return pretty(e.date); }).join(", ") + "." : "I do not see any half days left on the school dates."); }
      if (/\bwhat time|pick ?up|finish|end|early\b/.test(q)) return A("On a half day, pick up is at 11:30.");
      var nh = nextOfType(ctx, isHalf);
      return nh ? A("The next half day is " + pretty(nh.date) + ", " + when(today, nh.date) + ": " + label(nh) + ". Pick up is at 11:30.", /\bremind/.test(q) ? [{ id: "reminders", label: "Turn on reminders" }] : []) : A("I do not see a half day coming up.");
    }

    // Last day: of the year, before a break, or (when it is not said which) both
    var lastWord = /\b(last|final|end) (day|working day|school day|class|classes|date)\b/.test(q) || /\bwhen (does|do|will|is) (the |this |our |anagha |my child |she |he |school |classes |term |year |session )*(school|term|year|session|academic year|classes|anagha|my child|she|he|kids|children)?\s*(end|ends|finish|finishes|close|closes|over|break up|shut)\b/.test(q) || /\b(year|session|term) (end|ends|finish|finishes|close|closes|over)\b|\bto an end\b/.test(q) || /\b(end|finish|close) of (the |this )?(academic |school )?(year|session|term)\b/.test(q);
    if (lastWord && !/summer|ptm|meal|stand-up|observation/.test(q)) {
      var saysYear = /\b(year|academic|session)\b/.test(q) && !/\b(before|ahead of|christmas|holidays?|break|vacation|diwali)\b/.test(q);
      var saysBreak = /\b(before|ahead of|christmas|holidays?|break|term|xmas)\b/.test(q);
      var evs = sortedEvents(ctx), lw = evs.filter(function (e) { return e.date >= today && (e.lastDay || /last working day/i.test(e.title)); }).pop();
      var vacs = holidayRuns(ctx).filter(function (r) { return r.end >= today; });
      var yearEnd = lw ? lw.date : vacs.length ? lastSchoolDayBefore(ctx, vacs[vacs.length - 1].start) : null;
      var yev = yearEnd ? eventsOn(ctx, yearEnd).filter(function (e) { return isHalf(e) || /last working day/i.test(e.title); })[0] : null;
      var vac2 = yearEnd ? holidayRuns(ctx).filter(function (r) { return r.start > yearEnd && /vacation/i.test(r.e.title); })[0] : null;
      var yearText = yearEnd ? "The last school day of this academic year is " + pretty(yearEnd) + (yev && isHalf(yev) ? ", a half day with pick up at 11:30" : "") + (yev && yev.tentative ? ". The date may change" : "") + "." + (vac2 ? " The vacation starts " + pretty(vac2.start) + "." : "") : "";
      var hr = vacs[0], breakText = "";
      if (hr && !(vacs.length === 1 && hr.start > (yearEnd || ""))) { var ld = lastSchoolDayBefore(ctx, hr.start), ldev = eventsOn(ctx, ld).filter(isHalf)[0]; breakText = "The last school day before " + clean(hr.e.title) + " is " + pretty(ld) + (ldev ? ", a half day" : "") + ". The break runs " + range(hr) + ". School is back on " + pretty(firstSchoolDayAfter(ctx, hr.end)) + "."; }
      if (saysYear && yearText) return A(yearText);
      if (saysBreak && breakText) return A(breakText);
      if (breakText && yearText) return A(breakText + " " + yearText);
      if (yearText || breakText) return A(yearText || breakText);
      return A("I do not see the last day on the school dates.");
    }
    if (!/summer/.test(q) && /\bwhen (do|does|will|are|is) (the |our |anagha s )?(holidays?|break|christmas)\b.*\b(begin|start|close|come)\b|\bbreak (start|begin)\b|\b(school|class(es)?) (breaks?|closes?|shuts?) (up )?for\b/.test(q)) {
      var hb = holidayRuns(ctx).filter(function (r) { return r.end >= today; })[0];
      if (hb) { var lb = lastSchoolDayBefore(ctx, hb.start); return A(clean(hb.e.title) + " start on " + pretty(hb.start) + ". The last school day before is " + pretty(lb) + ". School is back on " + pretty(firstSchoolDayAfter(ctx, hb.end)) + "."); }
    }
    if (/\b(reopen|re-open|start again|restart|resume|back to school|school (starts|begins)|when (is|do) (school|classes) (start|begin|resume)|(school|classes|it) (will )?(start|begin|open)s?\b.*\bafter\b|(school|classes) opens? in\b|first (school )?day (of|in) (the )?(january|jan|new year|term)|\b(start|begin|reopen)s? after)/.test(q) && !/summer/.test(q)) {
      var hr2 = holidayRuns(ctx).filter(function (r) { return r.end >= today; })[0];
      if (!hr2) return A("I do not see a break coming up on the school dates.");
      return A("School reopens on " + pretty(firstSchoolDayAfter(ctx, hr2.end)) + ", after " + clean(hr2.e.title) + " (" + range(hr2) + ").");
    }

    // A named holiday or event
    var named = null;
    NAMED.forEach(function (n) { if (!named && n[1].test(q)) named = n; });
    if (named) {
      var hits = sortedEvents(ctx).filter(function (e) { return named[2].test(e.title); });
      var upcoming = hits.filter(function (e) { return e.date >= today; });
      var pool = upcoming.length ? upcoming : hits;
      if (!pool.length) return A("I do not see " + named[0] + " on the school dates.");
      var rr = runs(pool)[0];
      var isHol = isHoliday(rr.e);
      var base = named[0] + " is on " + range(rr) + (isHol ? ", so no school" : "") + (rr.e.tentative ? ". The date may change." : ".");
      if (needDetail.test(q)) base += " I don't have the time or place. Please ask the school.";
      if (rr.start < today) base = named[0] + " was on " + range(rr) + ".";
      return A(base);
    }

    // Holidays
    if (/\bholidays?\b|\bno school\b|\bschool (off|closed)\b|\bvacation\b|\bbreak\b/.test(q) && !/\bis there school\b/.test(q)) {
      var dh = parseDate(q, today);
      if (dh && !/\b(next|upcoming)\b/.test(q)) return A(schoolStatus(ctx, dh));
      var mo2 = parseMonth(q, today);
      if (mo2 >= 0 && /\b(this month|left|in|all|which|what)\b/.test(q)) {
        var y = +today.slice(0, 4), list = holidayRuns(ctx).filter(function (r) { return +r.start.slice(5, 7) - 1 === mo2 && (r.end >= today || /\bin\b/.test(q)); });
        if (/\bthis month\b/.test(q) && /\bleft\b|\bremaining\b|\bhow many\b/.test(q)) list = list.filter(function (r) { return r.end >= today; });
        return list.length ? A("Holidays in " + MONLONG[mo2] + ": " + list.map(function (r) { return clean(r.e.title) + " " + range(r); }).join("; ") + ".") : A("I do not see any holidays in " + MONLONG[mo2] + " on the school dates.");
      }
      var nxr = holidayRuns(ctx).filter(function (r) { return r.end >= today; })[0];
      if (!nxr) return A("I do not see another holiday on the school dates.");
      return A("The next holiday is " + clean(nxr.e.title) + ", " + range(nxr) + (nxr.start > today ? ", " + when(today, nxr.start) : ", on now") + ". School is back on " + pretty(firstSchoolDayAfter(ctx, nxr.end)) + ".");
    }

    // School on a day
    if (/\bschool\b|\bclass(es)?\b/.test(q) && parseDate(q, today)) return A(schoolStatus(ctx, parseDate(q, today)));
    if (/\bis (today|tomorrow)\b|\bis there (any|a)\b|\b(open|closed|working|off)\b/.test(q) && parseDate(q, today) && !/\b(happening|going on|anything|something|what)\b/.test(q)) return A(schoolStatus(ctx, parseDate(q, today)));

    // This week, tomorrow, next important date
    if (/\b(this week|next important|what do i need to do|anything (on|coming)|what is on|whats on)\b/.test(q) || (/\b(happening|going on|anything|something|any event)\b/.test(q) && /\b(tomorrow|today|this week|tonight)\b/.test(q))) {
      var one = /\b(tomorrow|today|tonight)\b/.test(q) ? parseDate(q, today) : null, start = one || today;
      var out = [], end = one ? one : /\bthis week\b/.test(q) ? add(today, 7 - ((dow(today) + 6) % 7) - 1) : add(today, 14);
      var mdd = myDays(ctx)[0];
      if (mdd && mdd.date >= start && mdd.date <= end) out.push({ d: mdd.date, t: "your meal day" });
      (ctx.standups || []).forEach(function (e) { if (e.date < start || e.date > end) return; (e.slots || []).forEach(function (s) { if (s.name && (ctx.mine || []).some(function (m) { return first(m).toLowerCase() === first(s.name).toLowerCase(); })) out.push({ d: e.date, t: "your " + (e.kind === "observation" ? "parent observation" : "stand-up") + (s.start ? " at " + s.start : "") }); }); });
      sortedEvents(ctx).forEach(function (e) { if (e.date >= start && e.date <= end && !(e.type === "holiday" && out.some(function (o) { return o.t === label(e); }))) out.push({ d: e.date, t: label(e) + (isHalf(e) ? ", pick up 11:30" : isHoliday(e) ? ", no school" : "") }); });
      out.sort(function (a, b) { return a.d < b.d ? -1 : 1; });
      if (/\bnext important\b/.test(q)) return out.length ? A("Your next important date is " + pretty(out[0].d) + ": " + out[0].t + ".") : A("I do not see anything important in the next two weeks.");
      var seen = {}, lines = [];
      out.forEach(function (o) { var k = o.d + o.t; if (!seen[k]) { seen[k] = 1; lines.push(pretty(o.d) + ": " + o.t); } });
      return A(lines.length ? (one ? pretty(one) + ": " : /\bthis week\b/.test(q) ? "This week: " : "Coming up: ") + lines.slice(0, 6).join(". ") + "." : (one ? "Nothing is listed for " + pretty(one) + "." : /\bthis week\b/.test(q) ? "Nothing is listed for the rest of this week." : "Nothing is listed in the next two weeks."));
    }

    // Meetings and events
    if (/\bptm\b|\bparent[- ]teacher\b|\bmeeting\b|\bgptm\b/.test(q)) {
      var m = nextOfType(ctx, function (e) { return e.type === "meeting"; });
      if (!m) return A("I do not see a parent-teacher meeting coming up.");
      var mr = runs(sortedEvents(ctx).filter(function (e) { return e.date >= today && e.type === "meeting" && e.title === m.title; }))[0];
      return A("The next parent-teacher meeting is " + range(mr) + " (" + clean(m.title) + (m.tentative ? ", the date may change" : "") + "), " + when(today, m.date) + "." + (needDetail.test(q) ? " I don't have the time, slot or whether it is online. Please ask the school." : ""));
    }
    if (/\b(events?|what is (on|coming)|whats (on|coming)|coming up|outings?|trips?|programme|program)\b/.test(q)) {
      if (/\bkids events|\bevents (in|around) bangalore|\bthings to do\b/.test(q)) return U("I only know the school's dates. The kids events PDF is on this page.");
      var dw = parseDate(q, today);
      if (dw && /\b(tomorrow|today|on)\b/.test(q)) { var es = eventsOn(ctx, dw); return A(es.length ? pretty(dw) + ": " + es.map(label).join("; ") + "." : "I do not see anything on the school dates for " + pretty(dw) + "."); }
      if (/\boutings?|trips?\b/.test(q)) { var o = nextOfType(ctx, function (e) { return e.type === "outing"; }); return o ? A("The next outing is " + pretty(o.date) + ": " + label(o) + ".") : A("I do not see an outing on the school dates."); }
      var ne = nextOfType(ctx, function (e) { return !isHoliday(e) && !isHalf(e) && e.type !== "standup"; });
      if (!ne) return A("I do not see another event on the school dates.");
      return A("The next school event is " + label(ne) + " on " + pretty(ne.date) + ", " + when(today, ne.date) + "." + (needDetail.test(q) ? " I don't have the time or place. Please ask the school." : ""));
    }

    // Phone calendar
    if (/\b(phone calendar|add .* calendar|google calendar|save .* calendar)\b/.test(q)) return A("Tap a date on the page, then the add-to-calendar button, to put it in your phone calendar.");

    return U();
  }

  return { answer: answer, NOT_THERE: NOT_THERE, _parseDate: parseDate, _norm: norm };
});
