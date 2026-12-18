"use strict";
// Third set, written after the other two were tuned, never used to change the rules before measuring.
module.exports = [
  { id: "meal-next", ok: /Tue 12 Jan/, qs: [ "hi, can you tell me when it is anaghas turn for the class lunch", "when do we have to send the food for the kids", "what is the date of our next communal meal",
    "I forgot, which day is our meal", "remind me which day I am cooking", "when are we on for lunch", "our lunch turn", "when's our day to feed the class", "when do I next send the communal lunch" ] },
  { id: "groceries", ok: /rice, dal|What to cook/, qs: [ "what groceries should i get for our day", "shopping list for the class meal", "what is the list of things to buy for lunch day", "what do i need to cook for twenty children", "what items has the school asked for" ] },
  { id: "holiday", ok: /Christmas|Wed 23 Dec/, qs: [ "when is the next time school is closed", "any holidays before january", "when do the winter holidays start", "when does anagha get a break from school", "tell me the next holiday please" ] },
  { id: "year-end", ok: /Wed 7 Apr/, qs: [ "which is the last working day for the children this academic year", "when does anaghas school year come to an end", "what is the final working day of the year", "what date does the school year close" ] },
  { id: "reopen", ok: /Mon 4 Jan/, qs: [ "which day does school open in january", "when do classes begin in the new year", "when is the first school day of january", "on which date will school reopen after the christmas break", "when do I send anagha back to school" ] },
  { id: "half", ok: /Fri 8 Jan|11:30/, qs: [ "is there a half day this month", "which dates are half days", "when is the next day children go home at 11:30", "when do I need to pick her up early next", "any early pick up days coming" ] },
  { id: "named", ok: /Republic Day|Sankranti|Good Friday/, qs: [ "do kids have school on republic day", "is school open on makara sankranti", "is good friday off", "is there a holiday for republic day" ] },
  { id: "date", ok: /Thu 24 Dec|No school/, qs: [ "will anagha have school on the 24th of december", "school on dec 24th", "is it a school day on 24 december" ] },
  { id: "ptm", ok: /Sat 9 Jan/, qs: [ "when is the next parents and teachers meeting", "when do i meet anaghas teacher next", "date of the next ptm please" ] },
  { id: "admin", ok: /Tap|Copy link|Pawan|reminders|free/i, qs: [ "how do i send this to my husband", "how can i add my second daughter", "i want to write to pawan", "how do i get notifications for this", "do you charge for this app" ] },
  { id: "private", kind: "private", ok: /own family/, qs: [ "which other family is bringing lunch next week", "who brought the meal on friday", "can you tell me who swapped their day with whom" ] },
  { id: "unknown", kind: "unknown", ok: /I don't have that/, qs: [ "how much is the monthly school fee", "what is the phone number of the class teacher", "what are the bus timings", "what is anaghas homework today" ] }
];
