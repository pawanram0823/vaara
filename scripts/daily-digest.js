// ═══════ DAILY USAGE DIGEST ═══════
// Separate from e2e-check.js on purpose -- that one is a synthetic
// browser test simulating a fake user. This one reports on REAL people:
// how many actually logged in, how many real plans got generated, which
// features got used, and what real errors real people hit. Pulled from
// the same tracking data that already exists, via stats.js's new
// ?format=digest mode.
const STATS_URL = process.env.VAARA_STATS_URL ||
  "https://getvaara.com/.netlify/functions/stats?key=Newhome@26&format=digest";

async function run() {
  const res = await fetch(STATS_URL);
  if (!res.ok) {
    console.error(`Failed to fetch digest: ${res.status}`);
    process.exit(1);
  }
  const data = await res.json();

  const lines = [];
  lines.push(`Vaara daily usage report -- ${data.period}`);
  lines.push(`Generated: ${data.generatedAt}`);
  lines.push("");
  lines.push(`Logins: ${data.logins}`);
  lines.push(`Meal plans generated: ${data.plansGenerated}`);
  lines.push("");

  lines.push("Feature usage:");
  const featureEntries = Object.entries(data.featureUsage).sort((a, b) => b[1] - a[1]);
  if (featureEntries.length === 0) {
    lines.push("  (no feature events in this period)");
  } else {
    for (const [name, count] of featureEntries) {
      lines.push(`  ${name}: ${count}`);
    }
  }
  lines.push("");

  lines.push(`Issues real users hit: ${data.issueCount}`);
  if (data.issueCount > 0) {
    for (const issue of data.issues) {
      lines.push(`  - [${issue.time}] ${issue.type}${issue.detail ? " -- " + issue.detail : ""}`);
    }
  } else {
    lines.push("  None in this period.");
  }
  lines.push("");

  // Reported separately from Issues on purpose -- a city/timezone mismatch
  // is a signal (someone traveling, a trial from abroad, a default city
  // never changed) rather than an error, and lumping the two together
  // used to flood the errors count with noise that had no fix.
  const locationMismatchCount = data.locationMismatchCount || 0;
  lines.push(`Location mismatches (city vs device timezone): ${locationMismatchCount}`);
  if (locationMismatchCount > 0) {
    for (const m of data.locationMismatches) {
      lines.push(`  - [${m.time}] ${m.type} -- city=${m.city || "?"}, tz=${m.timezone || "?"}`);
    }
  } else {
    lines.push("  None in this period.");
  }
  lines.push("");

  lines.push(`🎯 Concierge pilot applications: ${data.conciergeApplicationCount || 0}`);
  if (data.conciergeApplicationCount > 0) {
    for (const app of data.conciergeApplications) {
      lines.push(`  - [${app.ts}] ${app.name} (${app.phone}) -- ${app.city || "city not given"}, household of ${app.householdSize || "?"}, diet: ${app.diet || "not given"}`);
      if (app.biggestPain) lines.push(`      pain point: ${app.biggestPain}`);
    }
  }

  const body = lines.join("\n");
  console.log(body);

  // Write to a file GitHub Actions can pick up as the email body, since
  // multi-line output doesn't pass cleanly through step outputs directly.
  const fs = require("fs");
  fs.writeFileSync("digest-email-body.txt", body);

  // Also set a short subject-line summary as a step output
  const conciergeNote = data.conciergeApplicationCount > 0 ? `, ${data.conciergeApplicationCount} concierge app(s)` : "";
  const subjectSummary = data.issueCount > 0
    ? `${data.logins} logins, ${data.plansGenerated} plans, ${data.issueCount} issue(s)${conciergeNote}`
    : `${data.logins} logins, ${data.plansGenerated} plans, all clear${conciergeNote}`;
  fs.appendFileSync(process.env.GITHUB_OUTPUT || "/dev/null", `summary=${subjectSummary}\n`);
}

run().catch(err => {
  console.error("Digest script failed:", err.message);
  process.exit(1);
});
