// getvaara.com/parentplanner-taps: what parents tap on the class pages, as counts, with no key.
// It is read by Pawan's phone widget, which cannot hold a key. So it carries COUNTS ONLY:
// no child or parent names, no phone numbers, no typed words, no device codes, no feedback text.
//
// Where the counts come from: the class page (meal-rota.html) sends each tap to meal-rota.js, which keeps one record
// per India day in the "vaara-meal-rota-stats" store: how many phones opened it, a count per action, and a short
// timeline of the day's taps (at most 600 a day). Taps from the owner's phone and from preview mode are never sent.
//
// A tap with its own name (Plan my meal, Swap, Send grocery list ...) is shown by a fixed label written below.
// Any other tap is named by the button's own words on the page. Those words could, in rare cases, be something a
// parent typed into a box (older page versions read a text box's contents). So such a label is only shown when at
// least 2 different phones tapped it in that window and it holds no digits, @, links or [child] marks. Everything
// else is still counted, as "Other taps" in its part of the page.
const { getStore } = require("@netlify/blobs");
const { readReminderCounts } = require("./_reminder-stats.js");

const DAYS = 7, TOP = 30;
// [what parents did, where on the page]. Only names listed here count as taps. Not taps, so left out:
// open (counted as visits), error, things a parent was shown (menus_shown is "asked for menu ideas", a tap),
// pop outs that appeared on their own, matches made by the server, and the family-lock notice.
const LABELS = {
  picked_child: ["Picked their child", "Pick your child"],
  plan_open: ["Opened Plan my meal", "Meal helper"],
  menus_shown: ["Asked for menu ideas", "Meal helper"],
  menu_chosen: ["Picked a menu", "Meal helper"],
  sent_to_cook: ["Sent a menu to the cook", "Meal helper"],
  menu_saved: ["Saved what they served", "Your day"],
  grocery_whatsapp: ["Grocery list to WhatsApp", "Your day"],
  grocery_whatsapp_details: ["Grocery list to WhatsApp", "Day details"],
  grocery_copy: ["Copied the grocery list", "Day details"],
  order_bigbasket: ["Tapped BigBasket", "Groceries"],
  order_instamart: ["Tapped Instamart", "Groceries"],
  day_open: ["Opened a meal day", "Calendar"],
  event_open: ["Opened a school event", "Calendar"],
  coming_up_open: ["Opened Coming up", "Coming up for you"],
  notice_open: ["Opened the traffic map", "Calendar"],
  calendar_add: ["Add to calendar", "Calendar"],
  event_reminder: ["Event reminder to WhatsApp", "Calendar"],
  standup_sheet: ["Opened a school sheet", "Stand-ups"],
  standup_wa: ["Stand-up reminder to WhatsApp", "Stand-ups"],
  swap_start: ["Started a swap", "Swap"],
  swap_pick: ["Picked a family to swap", "Swap"],
  swap_asked: ["Asked for a swap", "Swap"],
  swap_accepted: ["Accepted a swap", "Swap"],
  day_swapped: ["Confirmed a day swap", "Swap"],
  tell_school: ["Told the school about a swap", "Swap"],
  ask_help_post: ["Posted a swap ask to the group", "Swap"],
  sorted_post: ["Posted Sorted to the group", "Swap"],
  child_added: ["Added a child", "Pick your child"],
  family_link: ["Linked another phone", "Pick your child"],
  reminders_on: ["Turned on reminders", "Reminders"],
  notify_enabled: ["Allowed notifications", "Reminders"],
  a2hs_add: ["Add to home screen", "Add to home screen"],
  worksheet: ["Opened a worksheet", "Worksheets"],
  other_class: ["Opened the other class", "Page header"],
  privacy_open: ["Opened the privacy promise", "Footer"],
  tell_pawan: ["Message Pawan on WhatsApp", "Feedback"],
  feedback_open: ["Opened the feedback form", "Feedback"],
  feedback: ["Sent feedback", "Feedback"],
  kriyothsava_card: ["Opened Kriyothsava", "Kriyothsava"],
  kriyothsava_flow: ["Kriyothsava event flow", "Kriyothsava"],
  kriyothsava_flyer: ["Kriyothsava flyer", "Kriyothsava"],
  kriyothsava_signups: ["Kriyothsava sign-ups", "Kriyothsava"],
  kriyothsava_invite_share: ["Shared Kriyothsava invite", "Kriyothsava"],
  kriyothsava_drum_signup: ["Drum Circle sign-up", "Kriyothsava"],
  kriyothsava_workshop_signup: ["Workshop sign-up", "Kriyothsava"],
  kriyothsava_workshop_vaara: ["Signed up for a workshop", "Kriyothsava"],
  kriyothsava_callout_tap: ["Workshop sign-ups and timings", "Kriyothsava"],
  carpool_open: ["Opened the carpool", "Carpool"],
  carpool_post: ["Posted in the carpool", "Carpool"],
  carpool_connect: ["Connect in the carpool", "Carpool"],
  carpool_whatsapp: ["Carpool WhatsApp chat", "Carpool"],
  carpool_remove: ["Removed a carpool post", "Carpool"],
  carpool_popup_tap: ["Carpool pop out: give or need", "Carpool"],
  carpool_popup_later: ["Closed the carpool pop out", "Carpool"],
  carpool_strip_tap: ["Carpool strip", "Carpool"],
  carpool_nudge_tap: ["Carpool connect pop out", "Carpool"],
  carpool_offer_submitted: ["Offered seats", "Carpool"],
  carpool_request_submitted: ["Asked for a ride", "Carpool"],
  carpool_contact_tapped: ["Carpool message on WhatsApp", "Carpool"],
  carpool_share_tapped: ["Shared carpool to the group", "Carpool"],
};

function istDay(d) { return new Date((d || new Date()).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); }
const clip = (t, n) => String(t || "").replace(/\s+/g, " ").trim().slice(0, n);
// A free-form tap label is shown only if it cannot be a typed name, number, address or link.
const SAFE_WORDS = t => t.length >= 2 && !/\d|@|https?:|www\.|\[child\]/i.test(t);
// Dates such as "Tue 8 Dec" are cut from labels like "Coming up for you: opened Sports Day, Tue 8 Dec" so one
// button counts as one row, whatever day it was about.
const DAY_WORD = /,?\s*\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+\d{1,2}\b.*$/i;

// One parsed tap: the key it is counted under, its words and its part of the page.
function tapItem(e) {
  if (e.n === "tap") {
    const x = clip(e.x, 90), i = x.indexOf(": ");
    const where = i > 0 ? clip(x.slice(0, i), 30) : "Elsewhere on the page";
    let what = clip(i > 0 ? x.slice(i + 2) : x, 44).replace(DAY_WORD, "").trim();
    what = what.replace(/^opened /, "Opened ").replace(/^closed /, "Closed ");
    if (what) what = what[0].toUpperCase() + what.slice(1);
    return { key: "t|" + where + "|" + what.toLowerCase(), what, where, free: true };
  }
  const l = LABELS[e.n];
  return l ? { key: "n|" + e.n, what: l[0], where: l[1], free: false } : null;
}

// Counts for one window of day records: taps per thing (and on how many phones), visits, phones.
function tally(records) {
  const items = new Map();
  for (const d of records) {
    for (const e of (d && d.log) || []) {
      const it = tapItem(e); if (!it) continue;
      let row = items.get(it.key);
      if (!row) items.set(it.key, row = { what: it.what, where: it.where, free: it.free, count: 0, phones: new Set() });
      row.count++; if (e.d) row.phones.add(e.d);
    }
  }
  // Free-form labels that fail the safety test fold into "Other taps" for their part of the page.
  const out = new Map();
  for (const row of items.values()) {
    const ok = !row.free || (row.phones.size >= 2 && SAFE_WORDS(row.what));
    const key = ok ? row.where + "|" + row.what : row.where + "|~other";
    let o = out.get(key);
    if (!o) out.set(key, o = { what: ok ? row.what : "Other taps", where: row.where, count: 0, phones: new Set() });
    o.count += row.count; row.phones.forEach(p => o.phones.add(p));
  }
  return [...out.values()]
    .map(o => ({ what: o.what, where: o.where, count: o.count, phones: o.phones.size }))
    .sort((a, b) => b.count - a.count || b.phones - a.phones || a.what.localeCompare(b.what))
    .slice(0, TOP);
}

// A visit is one phone's taps from opening the page until it opens again or goes quiet for 30 minutes.
function visitsOf(d) {
  const last = {}; let n = 0;
  for (const e of ((d && d.log) || []).slice().sort((a, b) => a.t - b.t)) {
    const k = e.d || "?", l = last[k];
    if (!l || e.n === "open" || e.t - l > 30 * 60000) n++;
    last[k] = e.t;
  }
  return n;
}
const tapCount = d => ((d && d.log) || []).filter(e => tapItem(e)).length;

async function build(now) {
  const st = getStore({ name: "vaara-meal-rota-stats", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
  const keys = Array.from({ length: DAYS }, (_, i) => istDay(new Date(now - i * 86400000)));
  const recs = await Promise.all(keys.map(k => st.get(k, { type: "json" }).catch(() => null)));
  const rems = await Promise.all(keys.map(k => readReminderCounts(k).catch(() => ({ sent: 0 }))));
  const days = keys.map((day, i) => {
    const d = recs[i];
    return { day, phones: d && Array.isArray(d.devices) ? d.devices.length : 0, visits: visitsOf(d), taps: tapCount(d),
      feedback: (d && d.counts && d.counts.feedback) || 0, reminders: rems[i].sent || 0 };
  });
  const weekPhones = new Set(); recs.forEach(d => ((d && d.devices) || []).forEach(p => weekPhones.add(p)));
  const sum = f => days.reduce((a, d) => a + d[f], 0);
  return {
    v: 1, timezone: "Asia/Kolkata", generatedAt: new Date(now).toISOString(), today: keys[0],
    totals: {
      today: { phones: days[0].phones, visits: days[0].visits, taps: days[0].taps, feedback: days[0].feedback, reminders: days[0].reminders },
      week: { phones: weekPhones.size, visits: sum("visits"), taps: sum("taps"), feedback: sum("feedback"), reminders: sum("reminders") },
    },
    days, // newest first
    top: { today: tally([recs[0]]), week: tally(recs) },
    note: "Counts only. Taps from the owner's phone are never counted. A tap row shows how many times and on how many phones.",
  };
}

exports.handler = async function (event) {
  if (event && event.httpMethod && event.httpMethod !== "GET") return { statusCode: 405, headers: { "Content-Type": "application/json" }, body: '{"error":"GET only"}' };
  try {
    return { statusCode: 200, body: JSON.stringify(await build(Date.now())), headers: { "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=120", "Netlify-CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=120",
      "X-Robots-Tag": "noindex, nofollow, noarchive" } };
  } catch (e) {
    return { statusCode: 500, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: '{"error":"stats_unavailable"}' };
  }
};
exports._build = build;
exports._tapItem = tapItem;
exports._tally = tally;
