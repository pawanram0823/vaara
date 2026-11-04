(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.VaaraStandups = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // Reads the school's stand-up sheet (and, when it gets filled, the parent observation tab).
  // The sheet is the source of truth; this only reads it. First names only, never surnames.
  // Input is the same shape the class page already builds: [{ name, rows: [[cell, ...], ...] }].

  var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

  function pad(n) { return String(n).padStart(2, "0"); }
  // "Nov 23 rd", "June 29th", "Sep 21st" -> "2026-11-23". The year is whichever one lands nearest to today.
  function parseDate(text, today) {
    var m = String(text == null ? "" : text).trim().match(/^([A-Za-z]{3,9})\.?\s*(\d{1,2})\s*(?:st|nd|rd|th)?$/i);
    if (!m) return null;
    var mon = MONTHS[m[1].slice(0, 3).toLowerCase()], day = +m[2];
    if (!mon || day < 1 || day > 31) return null;
    var t = today.split("-").map(Number), best = null, bestGap = Infinity;
    for (var y = t[0] - 1; y <= t[0] + 1; y++) {
      var d = Date.UTC(y, mon - 1, day);
      if (new Date(d).getUTCMonth() !== mon - 1) continue; // 31 Feb and friends
      var gap = Math.abs(d - Date.UTC(t[0], t[1] - 1, t[2]));
      if (gap < bestGap) { bestGap = gap; best = y; }
    }
    return best == null ? null : best + "-" + pad(mon) + "-" + pad(day);
  }
  // "2:45 PM to 2:55 PM" -> { start: "2:45 PM", label: "2:45 PM to 2:55 PM" }
  function parseSlot(text) {
    var s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    var m = s.match(/^(\d{1,2}[:.]\d{2}\s*[AP]M)/i);
    if (!m) return null;
    return { start: m[1].replace(".", ":").toUpperCase().replace(/\s*(AM|PM)/, " $1"), label: s };
  }
  // "avyan chintal " -> "Avyan"; "Farah Susan Binu" -> "Farah"; blank stays blank (an open slot)
  function firstNameOf(text) {
    var w = String(text == null ? "" : text).trim().split(/\s+/)[0] || "";
    return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : "";
  }
  // The name as written in the sheet, tidied. Only the owner view ever shows this; parents see first names.
  function fullNameOf(text) {
    return String(text == null ? "" : text).replace(/\s+/g, " ").trim().split(" ").map(function (w) { return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w; }).join(" ");
  }
  function kindOf(sheetName) { return /observ/i.test(String(sheetName || "")) ? "observation" : "standup"; }

  // The parent observation sheet is laid out differently: a "Nov 2026" row, then "17th" in a merged cell
  // (so the second row of the same day has a blank date), a child name, and "Full Day ( 9.00 am to 2.30 pm)".
  function tidyDuration(text) {
    var t = String(text == null ? "" : text).replace(/\s+/g, " ").trim().replace(/\s*\(\s*/, " (").replace(/\s*\)/, ")");
    return t;
  }
  function durationStart(text) {
    if (/full/i.test(text)) return "Full day";
    if (/half/i.test(text)) return "Half day";
    return "Full or half day";
  }
  function parseMonthRow(row, today) {
    for (var i = 0; i < row.length; i++) {
      // a month typed as a real date ("Nov 2026" formatted from 1 Nov) reaches us as an Excel day number
      var v = row[i];
      if (typeof v === "number" && v > 40000 && v < 80000) { var dt = new Date(Math.round((v - 25569) * 86400000)); return { mon: dt.getUTCMonth() + 1, year: dt.getUTCFullYear() }; }
      if (v instanceof Date && !isNaN(v)) return { mon: v.getUTCMonth() + 1, year: v.getUTCFullYear() };
      var m = String(row[i] == null ? "" : row[i]).trim().match(/^([A-Za-z]{3,9})\.?\s+(20\d{2})$/);
      if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return { mon: MONTHS[m[1].slice(0, 3).toLowerCase()], year: +m[2] };
    }
    return null;
  }
  // "The signup sheet closes on Nov 2nd, 2026" -> "2026-11-02"
  function parseClosing(row) {
    for (var i = 0; i < row.length; i++) {
      var m = String(row[i] == null ? "" : row[i]).match(/closes?\s+on\s+([A-Za-z]{3,9})\.?\s*(\d{1,2})\s*(?:st|nd|rd|th)?,?\s*(20\d{2})?/i);
      if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return (m[3] || "") + "|" + MONTHS[m[1].slice(0, 3).toLowerCase()] + "|" + (+m[2]);
    }
    return null;
  }

  // Returns [{ kind, date, slots: [{ start, label, name }] }], oldest first. Rows that are not
  // "date, time, name" (titles, headers, blanks) are skipped, so a new tab or a typo cannot break the rest.
  function parse(sheets, today) {
    var byKey = {}, order = [], closing = null;
    function add(kind, date, slot) {
      var key = kind + "|" + date;
      if (!byKey[key]) { byKey[key] = { kind: kind, date: date, slots: [] }; order.push(key); }
      byKey[key].slots.push(slot);
    }
    (sheets || []).forEach(function (sh) {
      var kind = (sh && sh.kind) || kindOf(sh && sh.name), month = null, lastDay = null;
      ((sh && sh.rows) || []).forEach(function (row) {
        if (!Array.isArray(row)) return;
        var c = parseClosing(row); if (c) closing = c;
        var mrow = parseMonthRow(row, today); if (mrow) { month = mrow; lastDay = null; return; }
        var date = parseDate(row[0], today), slot = parseSlot(row[1]);
        if (date && slot) { add(kind, date, { start: slot.start, label: slot.label, name: firstNameOf(row[2]), full: fullNameOf(row[2]) }); return; }
        // observation layout
        var dur = String(row[3] == null ? "" : row[3]);
        if (!month || !/full|half|choose/i.test(dur)) return;
        var d = String(row[1] == null ? "" : row[1]).trim().match(/^(\d{1,2})\s*(?:st|nd|rd|th)?$/i);
        if (d) lastDay = +d[1]; else if (String(row[1] == null ? "" : row[1]).trim() !== "") return;
        if (!lastDay) return;
        var iso = month.year + "-" + pad(month.mon) + "-" + pad(lastDay);
        var named = firstNameOf(row[2]);
        add("observation", iso, { start: named ? durationStart(dur) : "Full or half day", label: named ? tidyDuration(dur) : "Full or half day", name: named, full: fullNameOf(row[2]) });
      });
    });
    if (closing) {
      var parts = closing.split("|"), cy = +parts[0] || +today.slice(0, 4), cd = cy + "-" + pad(+parts[1]) + "-" + pad(+parts[2]);
      order.forEach(function (k) { if (byKey[k].kind === "observation") byKey[k].closed = cd; });
    }
    return order.map(function (k) { return byKey[k]; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind < b.kind ? -1 : 1; });
  }

  // The November rows as of 4 Nov 2026. Shown (and labelled as a copy) only if the live sheet cannot be read.
  var SNAPSHOT = {
    asOf: "2026-11-04",
    sheets: [{ name: "Nov 2026", rows: [
      ["Brahmakamala - Nov 2026"], ["Date", "Time Slot", "Name"],
      ["Nov 16th", "2:45 PM to 2:55 PM", "avyan chintal "], ["Nov 16th", "3:00 PM to 3:10 PM", "Samvid"], ["Nov 16th", "3:15 PM to 3:25 PM", "Farah Susan Binu"],
      ["Nov 23 rd", "2:45 PM to 2:55 PM", "Vaanya "], ["Nov 23 rd", "3:00 PM to 3:10 PM"], ["Nov 23 rd", "3:15 PM to 3:25 PM"],
      ["Nov 30th", "2:45 PM to 2:55 PM", "Aryaveer D"], ["Nov 30th", "3:00 PM to 3:10 PM"], ["Nov 30th", "3:15 PM to 3:25 PM"],
    ] }, { name: "Parent observation", kind: "observation", rows: [
      ["Please enter the child's name"], ["", "Date (Tuesday)", "Name", "Duration(select Full day / Half day)"], ["", "Nov 2026"],
      ["", "17th", "Liya", "Full Day( 9.00 am to 2.30 pm)"], ["", "", "Taarush", "Full Day( 9.00 am to 2.30 pm)"],
      ["", "24th", "Vaanya", "Full Day( 9.00 am to 2.30 pm)"], ["", "", "", "Choose the time slot"],
      ["Please Note:"], ["The signup sheet closes on Nov 2nd, 2026"],
    ] }],
  };

  return { parse: parse, parseDate: parseDate, parseSlot: parseSlot, firstNameOf: firstNameOf, fullNameOf: fullNameOf, SNAPSHOT: SNAPSHOT };
});
