"use strict";
// Pawan, 18 Dec 2026: "Send it on Sunday 7 pm to all those who have opted in for msgs".
// Runs at 7:00 PM IST on Sun 20 Dec 2026 (13:30 UTC), with one retry at 8:00 PM IST for any phone the first run
// missed. Already-sent phones are skipped, so the retry never sends twice. Does nothing on any other day, so the
// yearly repeat of the schedule is harmless. Stop it, no deploy, with PARENT_BROADCAST_KILL_SWITCH=1.
const { runHolidaysSend } = require("./parent-broadcast.js");

const FROM = Date.parse("2026-12-20T19:00:00+05:30") - 5 * 60 * 1000; // a few minutes early start is fine
const TO = Date.parse("2026-12-20T21:00:00+05:30");

exports.handler = async () => {
  const now = Date.now();
  if (now < FROM || now >= TO) return { statusCode: 200, body: "Not the send window." };
  const out = await runHolidaysSend();
  console.log("holiday-broadcast-sunday " + JSON.stringify(out));
  return { statusCode: 200, body: JSON.stringify(out) };
};
