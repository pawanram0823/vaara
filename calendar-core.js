// Family calendar core: the rules that decide whether a week lines up.
// Pure functions, no network, no clock. Used by calendar.html (browser) and by
// the Netlify functions and tests (Node). Dates are plain "YYYY-MM-DD" strings
// in the family's own local time; times are "HH:MM" 24 hour strings.
//
// Two kinds of entries:
//   school  - something the school put on the calendar. needsParent says whether
//             a parent has to be there (PTM, annual day, early pickup) or not
//             (holiday, exam). A school entry can be assigned to p1 or p2.
//   parent  - something that keeps one parent busy (a meeting, a trip).
//
// The one question the tool answers: for every school entry that needs a
// parent, who is free, and if someone is assigned, are they actually free?
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.VaaraCal = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MEMBERS = ["p1", "p2"];
  const MAX_PEOPLE = 25; // the Home team: nanny, grandparents, a neighbour; no real family reaches this
  const HELPER_ID = /^h[a-z0-9]{4,11}$/;
  const MAX_TITLE = 120;
  const MAX_NOTE = 200;
  const MAX_SPAN_DAYS = 62;
  const DEFAULT_MINUTES = 60; // an entry with a start time but no end time

  // ---------- dates ----------
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isValidDate(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  function toISO(dt) { return dt.getUTCFullYear() + "-" + pad(dt.getUTCMonth() + 1) + "-" + pad(dt.getUTCDate()); }
  function fromISO(s) { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); }
  function addDays(s, n) { const dt = fromISO(s); dt.setUTCDate(dt.getUTCDate() + n); return toISO(dt); }
  function daysBetween(a, b) { return Math.round((fromISO(b) - fromISO(a)) / 86400000); }
  function weekday(s) { return fromISO(s).getUTCDay(); } // 0 = Sunday
  function startOfWeek(s) { return addDays(s, -((weekday(s) + 6) % 7)); } // Monday
  function datesBetween(a, b) {
    const out = [];
    const n = Math.min(daysBetween(a, b), MAX_SPAN_DAYS);
    for (let i = 0; i <= n; i++) out.push(addDays(a, i));
    return out;
  }
  function isTime(s) { return typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s); }
  function toMin(t) { const [h, m] = t.split(":").map(Number); return h * 60 + m; }
  function fromMin(n) { return pad(Math.floor(n / 60)) + ":" + pad(n % 60); }

  let idCounter = 0;
  function genId() {
    const chars = "abcdefghjkmnpqrstuvwxyz23456789";
    let s = "";
    for (let i = 0; i < 10; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s + (idCounter++ % 10);
  }
  function cleanText(v, max) {
    return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  }

  // ---------- the Home team ----------
  // Helpers are people other than the two parents who sometimes take the child
  // (nanny, grandparent, a neighbour). Each has an id like "hk3m9x". A helper is
  // never deleted, only archived, so old weeks still read right.
  function sanitizePeople(list) {
    const out = [], seen = new Set();
    for (const raw of Array.isArray(list) ? list : []) {
      if (!raw || typeof raw !== "object" || !HELPER_ID.test(String(raw.id || ""))) continue;
      const name = cleanText(raw.name, 30);
      if (!name || seen.has(raw.id)) continue;
      seen.add(raw.id);
      const p = { id: raw.id, name };
      if (raw.archived === true) p.archived = true;
      out.push(p);
      if (out.length >= MAX_PEOPLE) break;
    }
    return out;
  }
  function newHelperId() { return "h" + genId().slice(0, 7); }
  function isHelper(id, people) {
    if (!HELPER_ID.test(String(id || ""))) return false;
    return people ? people.some(p => p.id === id) : true;
  }
  // Names for every person, parents and helpers, keyed by id.
  function allNames(names, people) {
    const out = Object.assign({}, names || {});
    for (const p of people || []) out[p.id] = p.name;
    return out;
  }
  // Everyone who could take the child: both parents, then helpers not archived.
  function candidates(people, parentOnly) {
    return MEMBERS.concat(parentOnly ? [] : (people || []).filter(p => !p.archived).map(p => p.id));
  }

  // ---------- class rules ----------
  // "Swimming needs someone every time" is said once per class, not once per week.
  // The key is the title in lower case, so "Swimming" and "swimming " are one class.
  const MAX_RULES = 100;
  function ruleKey(title) { return cleanText(title, MAX_TITLE).toLowerCase(); }
  // Applies a family's saved rules to entries about to be added.
  function applyRules(events, rules) {
    if (!rules) return events;
    return events.map(e => {
      if (!e || e.kind !== "school") return e;
      const r = rules[ruleKey(e.title)];
      return r && typeof r.needsParent === "boolean" ? Object.assign({}, e, { needsParent: r.needsParent }) : e;
    });
  }

  // ---------- entries ----------
  // Turns anything into a safe entry, or null if it cannot be one. Never trusts
  // the caller: the server runs every entry through this, the page does too.
  function sanitizeEvent(raw, people) {
    if (!raw || typeof raw !== "object") return null;
    const kind = raw.kind === "school" || raw.kind === "parent" ? raw.kind : null;
    if (!kind) return null;
    let who;
    if (kind === "school") who = "school";
    else if (MEMBERS.includes(raw.who) || raw.who === "both") who = raw.who; // "both" = it is for both parents
    else if (isHelper(raw.who, people)) who = raw.who; // a helper on the Home team
    else return null;
    const title = cleanText(raw.title, MAX_TITLE);
    if (!title) return null;
    if (!isValidDate(raw.date)) return null;
    const e = { id: /^[a-z0-9]{6,24}$/.test(String(raw.id || "")) ? raw.id : genId(), kind, who, title, date: raw.date };
    if (isValidDate(raw.endDate) && raw.endDate > raw.date && daysBetween(raw.date, raw.endDate) <= MAX_SPAN_DAYS) e.endDate = raw.endDate;
    let start = isTime(raw.start) ? raw.start : null;
    let end = start && isTime(raw.end) && toMin(raw.end) > toMin(raw.start) ? raw.end : null;
    if (e.endDate) { start = null; end = null; } // a multi day entry blocks whole days
    e.start = start;
    e.end = end;
    e.allDay = !start;
    e.needsParent = kind === "school" ? raw.needsParent === true || raw.needsParent === "true" : false;
    e.assignee = kind === "school" && e.needsParent && (MEMBERS.includes(raw.assignee) || raw.assignee === "both" || isHelper(raw.assignee, people)) ? raw.assignee : null; // "both" = both parents go
    e.parentOnly = kind === "school" && e.needsParent && (raw.parentOnly === true || raw.parentOnly === "true"); // a PTM: a helper cannot go
    if (e.parentOnly && isHelper(e.assignee, people)) e.assignee = null;
    e.off = kind === "parent" && (raw.off === true || raw.off === "true"); // a day off, not a meeting
    const note = cleanText(raw.note, MAX_NOTE);
    if (note) e.note = note;
    if (kind === "parent" && raw.src === "feed:" + who) e.src = raw.src; // came from a connected calendar
    return e;
  }
  function dedupeKey(e) {
    return [e.kind, e.who, e.date, e.endDate || "", e.start || "", e.title.toLowerCase()].join("|");
  }
  // Adds new entries to an existing list. Same entry added twice (re-uploading
  // the monthly schedule) is kept once. Returns { events, added, skipped }.
  function mergeEvents(existing, incoming, max, people) {
    const cap = max || 400;
    const out = existing.slice();
    const seen = new Set(out.map(dedupeKey));
    let added = 0, skipped = 0;
    for (const raw of incoming) {
      const e = sanitizeEvent(raw, people);
      if (!e) { skipped++; continue; }
      const k = dedupeKey(e);
      if (seen.has(k) || out.length >= cap) { skipped++; continue; }
      seen.add(k);
      out.push(e);
      added++;
    }
    return { events: out, added, skipped };
  }

  // Swaps one parent's synced entries for a fresh set. Entries the family typed
  // in, and the other parent's, are left alone. Returns { events, added }.
  function replaceFeed(existing, who, incoming, cap) {
    const src = "feed:" + who;
    const kept = existing.filter(e => e.src !== src);
    const room = Math.max(0, (cap || 600) - kept.length);
    const tagged = incoming.slice(0, room).map(e => Object.assign({}, e, { kind: "parent", who: who, src: src }));
    const r = mergeEvents(kept, tagged, cap || 600);
    return { events: r.events, added: r.added };
  }

  // ---------- calendar feed out (.ics) ----------
  function icsEscape(v) { return String(v == null ? "" : v).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); }
  function fold(line) {
    // lines over 75 bytes are folded with a leading space, per RFC 5545
    const out = []; let cur = "", bytes = 0;
    for (const ch of line) {
      const b = Buffer_len(ch);
      if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
      cur += ch; bytes += b;
    }
    out.push(cur);
    return out.join("\r\n ");
  }
  function Buffer_len(ch) { const c = ch.codePointAt(0); return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; }
  function stampDate(d) { return d.replace(/-/g, ""); }
  function stampTime(d, t) { return d.replace(/-/g, "") + "T" + t.replace(":", "") + "00"; }

  // The school's dates and the parent assignments, as a calendar a phone can
  // subscribe to. The parents' own busy time is left out on purpose: it is
  // already in their own calendars, and it is nobody else's business.
  // Times are written without a zone, so each phone shows them as local time.
  function toICS(events, names, calName, nowIso, people) {
    names = allNames(names, people);
    const nm = m => (names && names[m]) || (m === "p1" ? "Parent 1" : "Parent 2");
    const stamp = (nowIso || new Date().toISOString()).replace(/[-:]/g, "").replace(/\.\d+/, "").replace(/Z?$/, "Z").slice(0, 16);
    const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Vaara//Family calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
      "X-WR-CALNAME:" + icsEscape(calName || "Vaara family calendar"), "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H"];
    for (const e of events) {
      if (e.kind !== "school") continue;
      let title = e.title;
      if (e.needsParent) title += e.assignee === "both" ? " (both parents go)" : e.assignee ? " (" + nm(e.assignee) + " goes)" : " (a parent needs to go)";
      L.push("BEGIN:VEVENT", "UID:" + e.id + "@getvaara.com", "DTSTAMP:" + stamp, "SUMMARY:" + icsEscape(title));
      if (e.allDay || e.endDate) {
        L.push("DTSTART;VALUE=DATE:" + stampDate(e.date), "DTEND;VALUE=DATE:" + stampDate(addDays(e.endDate || e.date, 1)));
      } else {
        const end = e.end || fromMin(Math.min(1439, toMin(e.start) + DEFAULT_MINUTES));
        L.push("DTSTART:" + stampTime(e.date, e.start), "DTEND:" + stampTime(e.date, end));
      }
      if (e.note) L.push("DESCRIPTION:" + icsEscape(e.note));
      L.push("END:VEVENT");
    }
    L.push("END:VCALENDAR");
    return L.map(fold).join("\r\n") + "\r\n";
  }

  // ---------- clashes ----------
  function coversDate(e, date) { return date >= e.date && date <= (e.endDate || e.date); }
  function spanOn(e) {
    if (e.allDay || e.endDate) return [0, 1440];
    const s = toMin(e.start);
    return [s, e.end ? toMin(e.end) : Math.min(1440, s + DEFAULT_MINUTES)];
  }
  function overlaps(a, b) {
    const from = a.date > b.date ? a.date : b.date;
    const aEnd = a.endDate || a.date, bEnd = b.endDate || b.date;
    const to = aEnd < bEnd ? aEnd : bEnd;
    if (from > to) return false;
    const [as, ae] = spanOn(a), [bs, be] = spanOn(b);
    return as < be && bs < ae;
  }
  function busyWith(events, member, entry) {
    return events.filter(x => x.kind === "parent" && (x.who === member || (x.who === "both" && MEMBERS.includes(member))) && overlaps(x, entry));
  }

  // For every school entry that needs someone, work out who is free. The people
  // who count are both parents and, unless the entry is parentOnly, the Home
  // team (helpers who are not archived).
  //   covered - someone is assigned and is free
  //   clash   - someone is assigned but is busy or off at that time
  //   open    - nobody assigned yet, at least one person is free
  //   nobody  - nobody assigned and everyone is busy or off
  function analyse(events, fromDate, toDate, people) {
    const out = [];
    for (const e of events) {
      if (e.kind !== "school" || !e.needsParent) continue;
      const last = e.endDate || e.date;
      if (last < fromDate || e.date > toDate) continue;
      const pool = candidates(people, e.parentOnly);
      const conflicts = {};
      const ids = pool.concat(e.assignee && e.assignee !== "both" && !pool.includes(e.assignee) ? [e.assignee] : []);
      for (const m of ids) conflicts[m] = busyWith(events, m, e);
      const free = pool.filter(m => conflicts[m].length === 0);
      let status;
      if (e.assignee === "both") status = MEMBERS.every(m => free.includes(m)) ? "covered" : "clash";
      else if (e.assignee) status = conflicts[e.assignee] && conflicts[e.assignee].length === 0 ? "covered" : "clash";
      else status = free.length ? "open" : "nobody";
      out.push({ event: e, status, free, conflicts });
    }
    out.sort((a, b) => (a.event.date + (a.event.start || "")).localeCompare(b.event.date + (b.event.start || "")));
    return out;
  }
  const ATTENTION = { clash: 1, nobody: 1, open: 2 };
  function needsAttention(analysis) { return analysis.filter(a => a.status in ATTENTION); }

  // ---------- agenda ----------
  function agenda(events, fromDate, toDate) {
    const days = [];
    const n = Math.min(daysBetween(fromDate, toDate), MAX_SPAN_DAYS);
    for (let i = 0; i <= n; i++) {
      const date = addDays(fromDate, i);
      const items = events.filter(e => coversDate(e, date)).map(e => ({ event: e, continued: e.date !== date }));
      items.sort((a, b) => {
        if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
        return (a.event.start || "").localeCompare(b.event.start || "") || a.event.title.localeCompare(b.event.title);
      });
      days.push({ date, items });
    }
    return days;
  }

  // ---------- guessing whether a school entry needs a parent ----------
  const NEEDS = /\b(ptm|p\.t\.m|parent|parents|open house|annual day|sports day|concert|assembly|pick ?up|pickup|collect|early (dismissal|release|pick)|meeting|performance|workshop|fete|graduation|show and tell|exhibition|orientation|interview)\b/i;
  const NO_NEED = /\b(holiday|holidays|closed|no school|vacation|break|exam|exams|test|tests|festival|diwali|dussehra|pongal|onam|christmas|eid|republic day|independence day|gandhi jayanti|weekend|half[- ]day off)\b/i;
  // A PTM or an interview is for a parent. Dance or swimming can be anyone.
  const PARENT_ONLY = /\b(ptm|p\.t\.m|parent|parents|parent teacher|meeting|interview|orientation|admission)\b/i;
  function guessParentOnly(title) { return PARENT_ONLY.test(String(title || "")); }
  function guessNeedsParent(title) {
    if (NEEDS.test(title)) return true;
    if (NO_NEED.test(title)) return false;
    return true; // unknown: err on the side of showing it, the parent can untick
  }

  // ---------- typed or spoken sentence ----------
  const MONTHS = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
  const WEEKDAYS = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tues: 2, tue: 2, wednesday: 3, wed: 3, thursday: 4, thurs: 4, thur: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
  const MON_RE = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)";
  const WD_RE = "(sunday|monday|tuesday|wednesday|thursday|friday|saturday|thurs|thur|tues|sun|mon|tue|wed|thu|fri|sat)";

  function resolveDayMonth(day, month, year, today) {
    const y0 = Number(today.slice(0, 4));
    let y = year || y0;
    let iso = y + "-" + pad(month) + "-" + pad(day);
    if (!isValidDate(iso)) return null;
    if (!year && iso < today) { y = y0 + 1; iso = y + "-" + pad(month) + "-" + pad(day); if (!isValidDate(iso)) return null; }
    return iso;
  }
  function to24(h, m, ap) {
    h = Number(h); m = Number(m || 0);
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    if (h > 23 || m > 59) return null;
    return pad(h) + ":" + pad(m);
  }

  // Reads "PTM Friday 4pm", "dentist 12 Nov 3 to 4:30pm", "meeting tomorrow 14:00".
  // Returns { title, date, start, end } with null for anything it could not
  // find. It never guesses a time of day from a bare number ("at 4").
  function parseQuick(text, today) {
    let s = " " + String(text || "").replace(/\s+/g, " ").trim() + " ";
    const lower = () => s.toLowerCase();
    let date = null, start = null, end = null, m, byWeekday = false;

    // time range, with am/pm on one or both ends
    m = lower().match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:-|to|until|till)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/);
    if (m) {
      let ap1 = m[3] || m[6];
      if (!m[3] && m[6] === "pm" && Number(m[1]) > Number(m[4]) && Number(m[1]) <= 12) ap1 = "am";
      const a = to24(m[1], m[2], ap1), b = to24(m[4], m[5], m[6]);
      if (a && b && toMin(b) > toMin(a)) { start = a; end = b; s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length); }
    }
    if (!start) {
      m = lower().match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/);
      if (m) { const a = to24(m[1], m[2], m[3]); if (a) { start = a; s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length); } }
    }
    if (!start) {
      m = lower().match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
      if (m) { start = pad(Number(m[1])) + ":" + m[2]; s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length); }
    }
    if (!start) {
      m = lower().match(/\bnoon\b/);
      if (m) { start = "12:00"; s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length); }
    }

    // date
    const cut = () => { s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length); };
    m = lower().match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (m && isValidDate(m[0])) { date = m[0]; cut(); }
    if (!date) {
      m = lower().match(/\bday after tomorrow\b/);
      if (m) { date = addDays(today, 2); cut(); }
    }
    if (!date) {
      m = lower().match(/\btomorrow\b/);
      if (m) { date = addDays(today, 1); cut(); }
    }
    if (!date) {
      m = lower().match(/\btoday\b/);
      if (m) { date = today; cut(); }
    }
    if (!date) {
      m = lower().match(new RegExp("\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?" + MON_RE + "\\b(?:,?\\s*(\\d{4}))?"));
      if (m) { date = resolveDayMonth(Number(m[1]), MONTHS[m[2]], m[3] ? Number(m[3]) : 0, today); if (date) cut(); }
    }
    if (!date) {
      m = lower().match(new RegExp("\\b" + MON_RE + "\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s*(\\d{4}))?"));
      if (m) { date = resolveDayMonth(Number(m[2]), MONTHS[m[1]], m[3] ? Number(m[3]) : 0, today); if (date) cut(); }
    }
    if (!date) {
      m = lower().match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/); // day first, as in India
      if (m) {
        let y = m[3] ? Number(m[3]) : 0; if (y && y < 100) y += 2000;
        date = resolveDayMonth(Number(m[1]), Number(m[2]), y, today); if (date) cut();
      }
    }
    if (!date) {
      m = lower().match(new RegExp("\\b(?:(this|next|coming)\\s+)?" + WD_RE + "\\b"));
      if (m) {
        const target = WEEKDAYS[m[2]];
        let diff = (target - weekday(today) + 7) % 7;
        if (diff === 0 && m[1] !== "this") diff = 7;
        date = addDays(today, diff); cut(); byWeekday = true;
      }
    }

    // Strip leftover glue words and punctuation at both ends ("... on", "at ...").
    let title = s.replace(/\s+/g, " ").trim(), prev;
    do {
      prev = title;
      title = title
        .replace(/\s*\b(on|at|from|by|till|until|the|this|next|coming|and)\s*$/i, "")
        .replace(/^\s*\b(on|at|from|by|the)\b\s*/i, "")
        .replace(/\s*[,;:.\-]+\s*$/, "")
        .replace(/^\s*[,;:.\-]+\s*/, "")
        .trim();
    } while (title !== prev);
    // "Thu 5 Nov swimming": the day-month already says when, so a weekday word left at either end of the title is noise.
    if (date && !byWeekday) {
      const lead = title.replace(new RegExp("^" + WD_RE + "\\b[,.]?\\s*", "i"), "").trim();
      const tail = lead.replace(new RegExp("\\s*\\b" + WD_RE + "[,.]?$", "i"), "").trim();
      if (tail) title = tail;
    }
    return { title: cleanText(title, MAX_TITLE), date, start, end };
  }

  // ---------- calendar file (.ics) ----------
  function unescapeICS(v) { return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1"); }
  function readStamp(value, tzOffsetMin) {
    const m = String(value).trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
    if (!m) return null;
    if (m[4] === undefined) return { date: m[1] + "-" + m[2] + "-" + m[3], min: null, dateOnly: true };
    let dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
    if (m[7]) dt = new Date(dt.getTime() + (tzOffsetMin || 0) * 60000);
    return { date: toISO(dt), min: dt.getUTCHours() * 60 + dt.getUTCMinutes(), dateOnly: false };
  }
  const BYDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

  // Reads a calendar export (Google, Outlook, Apple) into busy entries between
  // fromDate and toDate. Handles one-off and the common repeating meetings
  // (daily, weekly on chosen days, monthly on the same date, yearly). Anything
  // else repeating (for example "second Tuesday") is counted in `skipped`.
  // Times in another zone than UTC are read as the family's own local time.
  function parseICS(text, opts) {
    opts = opts || {};
    const fromDate = opts.fromDate, toDate = opts.toDate, off = opts.tzOffsetMin || 0;
    const unfolded = String(text || "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
    const events = [];
    let skipped = 0, cur = null;
    const flush = () => {
      if (!cur || !cur.DTSTART) return;
      const status = (cur.STATUS || "").toUpperCase();
      if (status === "CANCELLED" || (cur.TRANSP || "").toUpperCase() === "TRANSPARENT") return;
      if (/FREE/i.test(cur["X-MICROSOFT-CDO-BUSYSTATUS"] || "")) return;
      const a = readStamp(cur.DTSTART, off);
      if (!a) return;
      let b = cur.DTEND ? readStamp(cur.DTEND, off) : null;
      const title = opts.busyOnly ? "Busy" : cleanText(unescapeICS(cur.SUMMARY || "Busy"), MAX_TITLE) || "Busy";
      let spanDays = 0, start = a.min == null ? null : fromMin(a.min), end = null;
      if (a.dateOnly) {
        spanDays = b && b.date > a.date ? daysBetween(a.date, b.date) - 1 : 0; // end date is exclusive
      } else if (b) {
        if (b.date > a.date) { spanDays = daysBetween(a.date, b.date); if (b.min === 0) spanDays -= 1; }
        else if (b.min != null && b.min > a.min) end = fromMin(b.min);
      }
      if (spanDays > MAX_SPAN_DAYS) spanDays = MAX_SPAN_DAYS;
      const mk = date => {
        const o = { title, date, start: spanDays > 0 ? null : start, end: spanDays > 0 ? null : end };
        if (spanDays > 0) o.endDate = addDays(date, spanDays);
        return o;
      };
      const inWindow = d => (!fromDate || addDays(d, spanDays) >= fromDate) && (!toDate || d <= toDate);
      if (!cur.RRULE) { if (inWindow(a.date)) events.push(mk(a.date)); return; }

      const rule = {};
      cur.RRULE.split(";").forEach(p => { const [k, v] = p.split("="); if (k && v) rule[k.toUpperCase()] = v; });
      const freq = rule.FREQ, interval = Math.max(1, parseInt(rule.INTERVAL || "1", 10) || 1);
      const unsupported = rule.BYSETPOS || rule.BYMONTHDAY || rule.BYYEARDAY || rule.BYWEEKNO ||
        (freq === "MONTHLY" && rule.BYDAY) || (freq === "YEARLY" && rule.BYDAY) || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq);
      if (unsupported) { skipped++; if (inWindow(a.date)) events.push(mk(a.date)); return; }
      const until = rule.UNTIL ? (readStamp(rule.UNTIL, off) || {}).date : null;
      const count = rule.COUNT ? parseInt(rule.COUNT, 10) : null;
      const days = freq === "WEEKLY" && rule.BYDAY
        ? rule.BYDAY.split(",").map(x => BYDAY[x.slice(-2)]).filter(x => x !== undefined)
        : [weekday(a.date)];
      const ex = new Set((cur.EXDATE || "").split(",").map(x => (readStamp(x, off) || {}).date).filter(Boolean));
      const startD = fromISO(a.date);
      const limit = toDate || addDays(a.date, 400);
      let n = 0, steps = 0;
      for (let d = a.date; d <= limit && steps < 6000; d = addDays(d, 1), steps++) {
        if (until && d > until) break;
        let hit = false;
        if (freq === "DAILY") hit = daysBetween(a.date, d) % interval === 0;
        else if (freq === "WEEKLY") hit = days.includes(weekday(d)) && Math.round(daysBetween(startOfWeek(a.date), startOfWeek(d)) / 7) % interval === 0;
        else {
          const dd = fromISO(d);
          const months = (dd.getUTCFullYear() - startD.getUTCFullYear()) * 12 + dd.getUTCMonth() - startD.getUTCMonth();
          hit = dd.getUTCDate() === startD.getUTCDate() &&
            (freq === "MONTHLY" ? months % interval === 0 : dd.getUTCMonth() === startD.getUTCMonth() && Math.round(months / 12) % interval === 0);
        }
        if (!hit) continue;
        n++;
        if (count && n > count) break;
        if (ex.has(d)) continue;
        if (inWindow(d)) events.push(mk(d));
        if (events.length > 600) { skipped++; break; }
      }
    };
    for (const line of unfolded) {
      if (line === "BEGIN:VEVENT") { cur = {}; continue; }
      if (line === "END:VEVENT") { flush(); cur = null; continue; }
      if (!cur) continue;
      const i = line.indexOf(":");
      if (i < 1) continue;
      const name = line.slice(0, i).split(";")[0].toUpperCase();
      const value = line.slice(i + 1);
      if (name === "EXDATE") cur.EXDATE = (cur.EXDATE ? cur.EXDATE + "," : "") + value;
      else if (!(name in cur)) cur[name] = value;
    }
    return { events, skipped };
  }

  // ---------- sharing ----------
  function prettyDate(s) {
    const dt = fromISO(s);
    return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getUTCDay()] + " " + dt.getUTCDate() + " " +
      ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][dt.getUTCMonth()];
  }
  function prettyTime(t) {
    const h = Math.floor(toMin(t) / 60), m = toMin(t) % 60;
    return ((h + 11) % 12 + 1) + (m ? ":" + pad(m) : "") + (h < 12 ? "am" : "pm");
  }
  // Plain text for a WhatsApp message: what needs a parent, and who has it.
  function shareText(events, names, fromDate, toDate, people) {
    names = allNames(names, people);
    const lines = [];
    const rows = analyse(events, fromDate, toDate, people);
    if (!rows.length) return "Nothing at school needs a parent between " + prettyDate(fromDate) + " and " + prettyDate(toDate) + ".";
    lines.push("School this week: who is going");
    for (const r of rows) {
      const e = r.event;
      const when = prettyDate(e.date) + (e.start ? ", " + prettyTime(e.start) : "");
      let who;
      const going = e.assignee === "both" ? "both of you" : (names[e.assignee] || e.assignee);
      if (r.status === "covered") who = e.assignee === "both" ? "both of you are going" : going + " is going";
      else if (r.status === "clash") who = e.assignee === "both" ? "both are down to go but " + MEMBERS.filter(m => r.conflicts[m].length).map(m => names[m] || m).join(" and ") + " is busy: check" : going + " is down to go but is busy: check";
      else if (r.status === "nobody") who = "nobody is free: needs a decision";
      else who = "not decided yet (" + r.free.map(f => names[f] || f).join(" or ") + (r.free.length === 1 ? " is free" : " can go") + ")";
      lines.push("- " + e.title + ", " + when + ": " + who);
    }
    return lines.join("\n");
  }


  // ---------- communal meal roster ----------
  // A school sheet with one tab per month: Date, Name of the Child, what to send, Day, number of meals.
  // Read here in the browser so other children's names never leave the page. Only rows for the
  // parent's own child are kept.
  const MONTH_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;
  const MONTH_NUM = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const DAY_NUM = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  function monthsIn(text) {
    const out = []; let m; const re = new RegExp(MONTH_RE.source, "gi");
    while ((m = re.exec(String(text || "")))) { const n = MONTH_NUM[m[1].slice(0, 3).toLowerCase()]; if (out.indexOf(n) < 0) out.push(n); }
    return out;
  }
  function yearIn(text) {
    const t = String(text || "");
    let m = /\b(20\d\d)\b/.exec(t); if (m) return Number(m[1]);
    m = /(?:[a-z]\s*[- ]\s*|\b)(2\d)\b(?!\d)/i.exec(t); if (m) return 2000 + Number(m[1]);
    return null;
  }
  function cell(v) { return v == null ? "" : String(v).trim(); }
  function findCols(rows) {
    for (let i = 0; i < Math.min(rows.length, 8); i++) {
      const r = rows[i].map(c => cell(c).toLowerCase());
      const nameCol = r.findIndex(c => /name of the child|child'?s? name/.test(c));
      const whatCol = r.findIndex(c => /contribution|provisions/.test(c));
      if (nameCol >= 0 && whatCol >= 0) {
        const dayCol = r.findIndex(c => /^days?$/.test(c));
        const mealsCol = r.findIndex(c => /no\.? of meals|meals to be sent/.test(c));
        let dateCol = r.findIndex(c => /^date$/.test(c));
        if (dateCol < 0) dateCol = 0; // some tabs leave the Date heading blank
        return { header: i, nameCol, whatCol, dayCol, mealsCol, dateCol };
      }
    }
    return null;
  }
  function firstToken(s) { return cell(s).toLowerCase().split(/\s+/)[0] || ""; }
  // sheets: [{ name, rows: [[cell, ...], ...] }]. Returns { isRoster, events, matchedNames, sheets }.
  function parseRoster(sheets, child, today) {
    const want = firstToken(child);
    // out.roster holds every upcoming day for the whole class (other families included). The school
    // already shares this sheet with all parents, but it is read in the browser and used only to let
    // a parent pick someone to swap with. It is never saved to the doc or sent to the server or model.
    const out = { isRoster: false, events: [], matchedNames: [], roster: [] };
    const thisYear = Number(String(today || "").slice(0, 4)) || new Date().getUTCFullYear();
    for (const sh of Array.isArray(sheets) ? sheets : []) {
      const rows = Array.isArray(sh.rows) ? sh.rows : [];
      const cols = findCols(rows);
      if (!cols) continue;
      out.isRoster = true;
      if (!want) continue;
      const title = String(sh.name || "") + " " + cell(rows[0] && rows[0][0]);
      let months = monthsIn(title);
      if (!months.length) continue;
      let year = yearIn(title);
      if (year == null) year = thisYear;
      let mi = 0, prevDay = 0, curYear = year;
      for (let i = cols.header + 1; i < rows.length; i++) {
        const r = rows[i];
        const first = cell(r[cols.dateCol]);
        const nameCell = cell(r[cols.nameCol]);
        if (!nameCell) { // a month label row, like "June", moves to that month
          const lab = monthsIn(first); const only = r.filter(c => cell(c)).length === 1;
          if (only && lab.length === 1) { const k = months.indexOf(lab[0]); if (k >= 0) { mi = k; prevDay = 0; } }
          continue;
        }
        const d = parseInt(first, 10);
        if (!(d >= 1 && d <= 31)) continue;
        const dayWord = cols.dayCol >= 0 ? cell(r[cols.dayCol]).slice(0, 3).toLowerCase() : "";
        const wantDow = dayWord in DAY_NUM ? DAY_NUM[dayWord] : null;
        // work out the month: stay in this one, or move on when the day number drops back; the weekday settles any doubt
        let pick = null;
        const order = [mi]; if (mi + 1 < months.length) order.push(mi + 1);
        if (d < prevDay && mi + 1 < months.length) order.reverse();
        for (const k of order) {
          let y = curYear; if (k > 0 && months[k] < months[0]) y = year + 1;
          const iso = y + "-" + pad(months[k]) + "-" + pad(d);
          if (!isValidDate(iso)) continue;
          if (wantDow == null || weekday(iso) === wantDow) { pick = { k, iso }; break; }
        }
        if (!pick) continue;
        mi = pick.k; prevDay = d;
        const upcoming = !today || pick.iso >= today;
        const mealsAll = cols.mealsCol >= 0 ? parseInt(cell(r[cols.mealsCol]), 10) : NaN;
        // The whole class's upcoming days, for the swap picker (browser only, never persisted or sent).
        const whatAll = cell(r[cols.whatCol]).replace(/\s+/g, " ").trim();
        if (upcoming) out.roster.push({ date: pick.iso, name: nameCell.slice(0, 60), mine: firstToken(nameCell) === want, meals: isFinite(mealsAll) ? mealsAll : null, what: /^[x\-\u2013\u2014.]*$/i.test(whatAll) ? "" : whatAll.slice(0, 500) });
        if (firstToken(nameCell) !== want) continue;
        if (today && pick.iso < today) continue;
        if (out.matchedNames.indexOf(nameCell) < 0) out.matchedNames.push(nameCell);
        const what = cell(r[cols.whatCol]);
        const meals = cols.mealsCol >= 0 ? parseInt(cell(r[cols.mealsCol]), 10) : NaN;
        const swapped = r.some((c, j) => j > Math.max(cols.whatCol, cols.dayCol, cols.mealsCol) && /swap/i.test(cell(c)));
        let note = "Groceries by 8:45 with the child" + (what ? ": " + what : "") + ". Lunch by 10:45." + (meals ? " " + meals + " meals." : "") + (swapped ? " Swapped." : "");
        if (note.length > MAX_NOTE) note = note.slice(0, MAX_NOTE - 1).trim() + "…";
        out.events.push({ title: "Communal meal", date: pick.iso, start: "08:45", end: "10:45", needsParent: true, note });
      }
    }
    const seen = new Set();
    out.events = out.events.filter(e => (seen.has(e.date) ? false : (seen.add(e.date), true)));
    out.roster.sort((a, b) => a.date.localeCompare(b.date));
    return out;
  }

  // ---------- school events calendar ----------
  // A second school sheet, one tab per month: Date, Day, Events, ... (holidays, stand-up
  // meetings, PTMs, half-days, outings). Read in the browser and shown alongside the meal
  // rota so parents see the whole month at a glance. Messier than the meal sheet: a date
  // cell can be one date ("9 November 2026"), a list ("2nd, 16th, 23rd, 30th November"),
  // or a range ("24th August to 28th August 2026").
  function eventType(title) {
    const t = String(title || "").toLowerCase();
    if (/stand ?up/.test(t)) return "standup";
    if (/holiday for (the )?(children|kids)/.test(t)) return "holiday"; // a PD day that is a full holiday, not a half day
    if (/half day|professional development|\bpdd\b/.test(t)) return "halfday";
    if (/holiday|deepavali|diwali|rajyotsava|balipadyami|jayanti|chaturthi|habba|gowri|muharram|christmas|sankranti|republic|gandhi|varamahalakshmi|milad|mahashivaratri|shivaratri|ramzan|ramadan|id\b|eid|good friday|amavasya|navratri|dussehra|dusshera|ugadi|onam|pongal/.test(t)) return "holiday";
    if (/gptm|\bptms?\b|meeting|montessori for families|orientation|workshop|parenting/.test(t)) return "meeting";
    if (/outing|picnic|outdoor|day out/.test(t)) return "outing"; // community days, photo days, gatherings and school reopening are plain events
    return "event";
  }
  function cleanEventTitle(s) {
    let t = String(s || "").replace(/\s+/g, " ").trim();
    t = t.replace(/\(half day[^)]*\)/i, "").replace(/\d{1,2}[:.]\d{2}\s*[-\u2013]\s*\d{1,2}[:.]\d{2}\s*(am|pm)?/i, "");
    t = t.replace(/\s*[-\u2013]\s*$/, "").replace(/\s+/g, " ").trim();
    return t.slice(0, 80);
  }
  // Pull every calendar day a date cell refers to, resolving month/year from the cell or the tab.
  function datesInCell(text, ctxMonth, ctxYear) {
    const raw = String(text || "");
    if (!raw.trim()) return [];
    const monthsHere = monthsIn(raw);
    const yr = yearIn(raw) || ctxYear;
    if (!yr) return [];
    const nums = (raw.replace(/(\d+)(st|nd|rd|th)/gi, "$1").match(/\b([1-9]|[12]\d|3[01])\b/g) || []).map(Number);
    if (!nums.length) return [];
    // a single-month "X to Y" range (even with the month word between the two numbers) expands to every day
    let days = nums;
    const hasRange = /\bto\b|through|\u2013|\u2014/i.test(raw) || /\d\s*-\s*\d/.test(raw);
    if (hasRange && nums.length === 2 && nums[1] > nums[0] && nums[1] - nums[0] <= 20 && monthsHere.length <= 1) {
      days = []; for (let d = nums[0]; d <= nums[1]; d++) days.push(d);
    }
    const mo = monthsHere.length === 1 ? monthsHere[0] : (ctxMonth || monthsHere[0]);
    if (!mo) return [];
    const out = [];
    days.forEach(d => { const iso = yr + "-" + pad(mo) + "-" + pad(d); if (isValidDate(iso) && out.indexOf(iso) < 0) out.push(iso); });
    return out;
  }
  // A real date cell arrives from the spreadsheet reader as an Excel serial number (days since
  // 1899-12-30) or a Date, not as text. Turn either into a yyyy-mm-dd string; leave text alone.
  function dateCellText(v) {
    if (v instanceof Date && !isNaN(v.getTime())) return toISO(v);
    if (typeof v === "number" && isFinite(v) && v >= 20000 && v <= 80000) return toISO(new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000));
    return cell(v);
  }
  function parseSchoolEvents(sheets, today) {
    const out = { isEvents: false, events: [] };
    const seen = new Set();
    for (const sh of Array.isArray(sheets) ? sheets : []) {
      const rows = Array.isArray(sh.rows) ? sh.rows : [];
      // header row has an Events column (and usually Date + Day)
      let header = -1, dateCol = 0, evCol = -1;
      for (let i = 0; i < Math.min(rows.length, 8); i++) {
        const r = rows[i].map(c => cell(c).toLowerCase());
        const e = r.findIndex(c => /^events?$/.test(c));
        if (e >= 0) { header = i; evCol = e; const d = r.findIndex(c => /^date$/.test(c)); dateCol = d >= 0 ? d : 0; break; }
      }
      if (header < 0) continue;
      out.isEvents = true;
      const title = String(sh.name || "") + " " + cell(rows[0] && rows[0][0]);
      const ctxMonths = monthsIn(title), ctxYear = yearIn(title);
      const ctxMonth = ctxMonths.length === 1 ? ctxMonths[0] : null;
      for (let i = header + 1; i < rows.length; i++) {
        const r = rows[i] || [];
        const ev = cleanEventTitle(cell(r[evCol]));
        if (!ev || /^-+$/.test(ev)) continue;
        const dtext = dateCellText(r[dateCol]);
        const direct = /^\d{4}-\d{2}-\d{2}$/.test(dtext) && isValidDate(dtext) ? [dtext] : null;
        const dates = direct || datesInCell(dtext, ctxMonth, ctxYear);
        for (const date of dates) {
          if (today && date < today) continue;
          const type = eventType(ev);
          const half = /half day|professional development/i.test(cell(r[evCol])) && !/holiday for (the )?(children|kids)/i.test(cell(r[evCol]));
          const key = date + "|" + ev.toLowerCase();
          if (seen.has(key)) continue; seen.add(key);
          out.events.push({ date: date, title: ev, type: type, half: half });
        }
      }
    }
    out.events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
    return out;
  }

  return {
    MEMBERS, isValidDate, addDays, daysBetween, weekday, startOfWeek, datesBetween, toISO, isTime, toMin, fromMin,
    sanitizeEvent, mergeEvents, replaceFeed, toICS, dedupeKey, overlaps, analyse, needsAttention, agenda, coversDate,
    guessNeedsParent, guessParentOnly, parseQuick, parseICS, shareText, prettyDate, prettyTime, genId,
    parseRoster, parseSchoolEvents, MAX_RULES, ruleKey, applyRules, MAX_PEOPLE, sanitizePeople, newHelperId, isHelper, allNames, candidates,
  };
});
