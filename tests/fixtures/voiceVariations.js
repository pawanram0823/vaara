"use strict";
// How real parents ask. Each intent: the wording variations, and what a right answer must contain.
// today = Fri 18 Dec 2026, child = Anagha, meal days Tue 12 Jan and Wed 10 Feb 2027.
module.exports = [
  { id: "meal-next", ok: /Tue 12 Jan/, qs: [
    "when is my meal day", "when is my childs communal meal", "when is anaghas communal meal", "when do I have to send lunch", "when is my turn for lunch", "when is our turn to bring food",
    "which day do I need to send the meal", "what day is our communal lunch", "when is my communal meal day", "when do we bring the meal", "my meal day when", "meal day date", "when is my day to cook for the class",
    "when do I cook for the kids", "when do i send food for the class", "what is my lunch day", "when is anagha's turn to bring lunch", "when is the next time I send the meal", "next meal day for my child",
    "when should I send the class meal", "tell me my meal day", "do I have a meal day coming", "when is the communal lunch for my daughter", "when is my communal day", "meal duty when", "when is my cooking day",
    "when is our lunch day for the class", "when do I need to cook", "what date is my meal", "which date do I send the meal", "when is the community meal", "when is my family's meal day" ] },
  { id: "meal-days-until", ok: /in 25 days/, qs: [
    "how many days until my meal day", "how many days left for my meal day", "how long until my meal day", "how many days till my turn for lunch", "days left for the communal meal", "how soon is my meal day", "is my meal day soon" ] },
  { id: "groceries", ok: /rice, dal/, qs: [
    "what do I need to bring for my meal day", "what groceries do I need", "what should I send for the meal", "what is on my grocery list", "what do i buy for the communal meal", "shopping list for my meal day",
    "what ingredients do I need", "what to cook for my meal day", "what is the list for my day", "which groceries for my turn", "what does the school want me to bring", "grocery list please", "what should I cook",
    "what do I have to make for the class lunch", "what items should I buy for my meal day", "list of groceries for anaghas meal", "what all do I need to buy" ] },
  { id: "holiday-next", ok: /Christmas|Wed 23 Dec/, qs: [
    "when is the next holiday", "when is the next school holiday", "what is the next holiday", "when is the next break", "when is the next day off", "when does the next holiday start", "next holidays", "next holiday date",
    "when is school closed next", "when are the holidays", "when is the christmas break", "are there holidays coming up", "when is the next leave", "when is the next no school day", "when is next vacation",
    "which is the next holiday", "when will school be closed", "is there any holiday coming", "when do the holidays start", "upcoming holidays" ] },
  { id: "last-day-break", ok: /Tue 22 Dec/, qs: [
    "when is the last school day before christmas", "what is the last day of school before the holidays", "when is the last working day before christmas holidays", "last day before the christmas break",
    "when do the holidays begin", "when does school close for christmas", "when does school break for christmas", "when is the last day before holidays", "when does the term end", "last day of school this month",
    "what is the last day before the break", "when is the last class before christmas", "last day to go to school before christmas" ] },
  { id: "last-day-year", ok: /Wed 7 Apr/, qs: [
    "when is the last day for anagha this academic year", "when is the last day of the academic year", "when does the academic year end", "when does the school year end", "last day of school this year",
    "what is the last working day of the year", "when is the last day of school", "when does anagha finish this year", "last day of the year for the kids", "when is the last day of this session", "when is the last day of the academic session",
    "when does the session end", "when is the final day of school this year", "last day of class this academic year", "when is the last day of the school year for my daughter", "when does the year finish",
    "when is the last working day for the children", "when is the last day of school for anagha", "last school day of the academic year", "when is the end of the academic year", "when does this academic year close" ] },
  { id: "reopen", ok: /Mon 4 Jan/, qs: [
    "when does school reopen", "when does school reopen after christmas", "when does school start again", "when is school back", "when do classes resume", "when do we go back to school",
    "when does school restart", "when is the school reopening date", "when will school open after the holidays", "when are classes starting again", "what date does school begin after the break", "when does school re-open",
    "when is the first day back", "school reopening", "when do the kids go back", "when does anagha go back to school", "reopening date after christmas holidays" ] },
  { id: "half-next", ok: /Fri 8 Jan/, qs: [
    "when is the next half day", "next half day", "when is the next early pickup", "when are the children picked up early", "is there a half day coming", "when is the next short day", "which day is a half day",
    "when is the next half day for the kids", "when do the kids finish early", "when is the early dismissal", "when is school half day next", "upcoming half days", "when is the next half-day", "when is the next halfday", "any half days coming up" ] },
  { id: "pickup", ok: /11:30/, qs: [
    "what time is pickup on a half day", "what time do the children finish on a half day", "when do I pick up on half days", "half day pick up time", "what time does school end on half day", "what time should I pick up anagha on a half day",
    "pickup time for half day", "what time is half day dismissal", "when is pick up on half days" ] },
  { id: "half-count", ok: /half days left/i, qs: [
    "how many half days are left", "how many half days", "how many half days are remaining", "how many half days do we have", "number of half days left" ] },
  { id: "republic", ok: /Republic Day/, qs: [
    "is there school on republic day", "when is republic day", "is republic day a holiday", "is school closed on republic day", "republic day holiday", "will there be school on republic day", "is republic day off", "do we have school on 26 january", "is there school on 26th january" ] },
  { id: "sankranti", ok: /Sankranti|Pongal/i, qs: [
    "when is sankranti", "is pongal a holiday", "is school closed for sankranti", "makara sankranti holiday", "is there school on pongal", "when is the pongal holiday" ] },
  { id: "good-friday", ok: /Good Friday/, qs: [ "is good friday a holiday", "when is good friday", "is there school on good friday", "good friday holiday", "is school closed on good friday" ] },
  { id: "diwali", ok: /Diwali|Deepavali/i, qs: [ "when is diwali holiday", "is school closed for diwali", "diwali holidays", "when is deepavali", "when are the diwali holidays" ] },
  { id: "summer", ok: /Mon 12 Apr to Mon 17 May/, qs: [
    "when is the summer vacation", "when do summer holidays start", "when is summer break", "when does summer vacation begin", "summer holidays dates", "when is the summer holiday", "when are the summer holidays", "when does the summer vacation start" ] },
  { id: "school-on-date", ok: /No school on Thu 24 Dec/, qs: [
    "is there school on 24 december", "is school open on 24th december", "is there school on december 24", "is school on 24 dec", "do we have school on 24 december", "will school be open on 24 december", "is 24 december a holiday" ] },
  { id: "school-tomorrow", ok: /Sat 19 Dec|Saturday/, qs: [ "is there school tomorrow", "is school tomorrow", "do we have school tomorrow", "will school be open tomorrow", "is tomorrow a school day", "is there school tmrw", "any school tomorrow", "is there class tomorrow" ] },
  { id: "ptm", ok: /parent-teacher meeting is Sat 9 Jan/, qs: [
    "when is the next ptm", "when is the parent teacher meeting", "when is the next parent teacher meeting", "when is the ptm", "next ptm date", "when is the parents meeting", "when is the parent teacher conference", "when do we meet the teacher",
    "when is the next parents teachers meeting", "ptm when", "when is the next meeting with the teacher", "when is the next parent meeting" ] },
  { id: "event-next", ok: /./, kind: "answer", qs: [
    "when is the next school event", "what is the next event", "any events coming up", "what events are coming", "what is coming up at school", "when is the next function", "next programme at school", "what is the next activity at school" ] },
  { id: "week", ok: /Nothing is listed|This week/, qs: [ "what is on this week", "what is happening this week", "anything this week", "what do I need to do this week", "what is on this week at school", "any events this week" ] },
  { id: "tomorrow", ok: /Sat 19 Dec/, qs: [ "what is on tomorrow", "what do I need to do tomorrow", "anything tomorrow", "what is happening tomorrow", "what is on tmrw" ] },
  { id: "swap", ok: /Swap|swap/, qs: [
    "can I swap my meal day", "how do I swap my day", "I cannot make my meal day", "can someone take my meal day", "how to exchange my meal day", "I want to swap my turn", "can we change our meal day", "how do I trade my day with another family", "swap my day" ] },
  { id: "reminders", ok: /reminders/i, qs: [ "can I get reminders", "how do I turn on reminders", "will you remind me", "can you remind me before my meal day", "how do I get notifications", "set a reminder", "can I get alerts", "turn on notifications" ] },
  { id: "reminders-off", ok: /Turn off reminders/, qs: [ "how do I turn off reminders", "stop the reminders", "stop notifications", "I do not want reminders anymore", "how to disable reminders" ] },
  { id: "privacy", ok: /first names/i, qs: [ "is this safe", "is my childs data private", "who can see my childs name", "is this page private", "is it secure", "what data do you keep", "is my information safe", "privacy" ] },
  { id: "free", ok: /free for parents/i, qs: [ "is this free", "does it cost anything", "how much does this cost", "is there any charge", "is it free to use", "do I have to pay" ] },
  { id: "howto", ok: /Tap your child/i, qs: [ "how do I use this", "how does this work", "what can you do", "what is this", "help me use this", "how to use this page" ] },
  { id: "add-child", ok: /another child/i, qs: [ "how do I add another child", "I have two kids", "add my second child", "can I add my son too", "add my other daughter" ] },
  { id: "share", ok: /Copy link/i, qs: [ "how do I share this with my husband", "can I send this to my wife", "share this page", "copy the link", "share the calendar with my family" ] },
  { id: "feedback", ok: /Pawan/, qs: [ "something is wrong", "I want to give feedback", "how do I contact you", "report a problem", "I want to tell you something", "this is not working" ] },
  { id: "standup", ok: /stand-up.*Wed 20 Jan/, qs: [ "when is my stand up", "when is my standup", "when is anagha's stand-up", "what day is my stand up", "when is our standup", "my stand-up date" ] },
  { id: "private", kind: "private", ok: /own family/, qs: [
    "who swapped with me", "who is bringing the meal next week", "what did the other parents bring", "which family has the meal tomorrow", "who is attending the ptm", "whose turn is it next week", "what did last week's family bring" ] },
  { id: "unknown", kind: "unknown", ok: /I don't have that/, qs: [
    "what is the school fee", "what is the teachers phone number", "what is on the canteen menu", "what is the school bus timing", "what is the homework", "what is the uniform", "what is the weather tomorrow", "who is the principal",
    "what is the syllabus", "how is my child doing in class" ] }
];
