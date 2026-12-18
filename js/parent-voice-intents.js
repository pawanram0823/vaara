"use strict";
// The closed list of things the parent planner can answer. Used by the page and by the voice-intent function, so both agree.
// When the page's own rules do not recognise a question, Claude is asked only to pick one id from this list (never to answer).
// The page then asks its own engine the plain wording below, and the engine answers from the school's dates.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.VaaraVoiceIntents = factory();
})(typeof self !== "undefined" ? self : this, function () {
  var MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  // id, what it means (shown to Claude), the plain question the engine understands
  var INTENTS = [
    ["meal_next", "when is MY child's communal meal day / when do I send lunch", "when is my meal day"],
    ["meal_days_until", "how many days until my meal day", "how many days until my meal day"],
    ["groceries", "what to buy or bring or cook for my meal day, the grocery list", "what groceries do I need for my meal day"],
    ["holiday_next", "the next school holiday or day off", "when is the next holiday"],
    ["last_day_break", "last school day before the next holidays or break", "when is the last school day before the holidays"],
    ["last_day_year", "last day of the academic year or session", "when is the last day of the academic year"],
    ["reopen", "when school starts again after a break", "when does school reopen"],
    ["half_next", "the next half day (early pick up)", "when is the next half day"],
    ["pickup_time", "what time pick up is on a half day", "what time is pick up on a half day"],
    ["half_count", "how many half days are left", "how many half days are left"],
    ["summer", "summer vacation dates", "when is the summer vacation"],
    ["republic", "Republic Day", "is there school on republic day"],
    ["independence", "Independence Day", "is there school on independence day"],
    ["good_friday", "Good Friday", "when is good friday"],
    ["sankranti", "Makara Sankranti or Pongal", "when is sankranti"],
    ["ugadi", "Ugadi", "when is ugadi"],
    ["ramzan", "Ramzan, Eid", "when is ramzan"],
    ["shivaratri", "Maha Shivaratri", "when is shivaratri"],
    ["may_day", "May Day, Labour Day", "when is may day"],
    ["christmas", "Christmas holidays", "when is the christmas break"],
    ["diwali", "Diwali, Deepavali", "when is diwali"],
    ["school_on_date", "is there school on one particular date or day (give the date as YYYY-MM-DD in the date field)", "DATE"],
    ["ptm", "parent teacher meeting dates", "when is the next ptm"],
    ["event_next", "the next school event, function or outing", "when is the next school event"],
    ["week", "what is happening this week", "what is on this week"],
    ["tomorrow", "what is happening tomorrow", "what is on tomorrow"],
    ["swap", "how to swap or change my meal day", "how do I swap my meal day"],
    ["swap_status", "has anyone answered my swap request", "has anyone answered my swap"],
    ["reminders_on", "how to get reminders or notifications", "how do I get reminders"],
    ["reminders_off", "how to stop reminders", "how do I turn off reminders"],
    ["privacy", "is this safe, private, what data is kept", "is this private"],
    ["free", "is this free or does it cost money", "is this free"],
    ["howto", "how to use this page", "how do I use this"],
    ["add_child", "add another child", "how do I add another child"],
    ["change_child", "change my child or class", "how do I change my child"],
    ["feedback", "report a problem or write to the maker", "I want to give feedback"],
    ["share", "share this page with someone at home", "how do I share this page"],
    ["standup", "my child's stand-up date", "when is my stand-up"],
    ["observation", "my parent observation date", "when is my parent observation"],
    ["standup_free", "which stand-up slots are free", "which stand-up slots are free"],
    ["phone_calendar", "add dates to my phone calendar", "how do I add this to my phone calendar"],
    ["other_family", "asks about ANOTHER family or child: who is bringing, who swapped, what others brought", "who swapped with me"]
  ];
  var BY = {}; INTENTS.forEach(function (i) { BY[i[0]] = i; });
  function ok(id) { return !!BY[id]; }
  // The plain question for an intent. A date (YYYY-MM-DD) only matters for school_on_date.
  function build(id, date) {
    var i = BY[id]; if (!i) return null;
    if (id !== "school_on_date") return i[2];
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
    if (!m || +m[2] < 1 || +m[2] > 12) return null;
    return "is there school on " + (+m[3]) + " " + MON[+m[2] - 1];
  }
  return { INTENTS: INTENTS, ok: ok, build: build };
});
