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

  // Returns [{ kind, date, slots: [{ start, label, name }] }], oldest first. Rows that are not
  // "date, time, name" (titles, headers, blanks) are skipped, so a new tab or a typo cannot break the rest.
  function parse(sheets, today) {
    var byKey = {}, order = [];
    (sheets || []).forEach(function (sh) {
      var kind = kindOf(sh && sh.name);
      ((sh && sh.rows) || []).forEach(function (row) {
        if (!Array.isArray(row)) return;
        var date = parseDate(row[0], today), slot = parseSlot(row[1]);
        if (!date || !slot) return;
        var key = kind + "|" + date;
        if (!byKey[key]) { byKey[key] = { kind: kind, date: date, slots: [] }; order.push(key); }
        byKey[key].slots.push({ start: slot.start, label: slot.label, name: firstNameOf(row[2]), full: fullNameOf(row[2]) });
      });
    });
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
    ] }],
  };

  return { parse: parse, parseDate: parseDate, parseSlot: parseSlot, firstNameOf: firstNameOf, fullNameOf: fullNameOf, SNAPSHOT: SNAPSHOT };
});
