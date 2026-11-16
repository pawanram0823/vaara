// Admin-only endpoint. Two things this solves that nothing else in the
// codebase did before: (1) a real way to grant/extend someone's paid access
// with an actual expiry date, since clicking "Subscribe" never confirms
// payment or marks anyone active — see index.html's markSubscribed() comment;
// (2) a full list of everyone who has ever registered, not just the last
// 14 days shown by stats.js.
//
// Protected by the same ADMIN_KEY env var as stats.js — never called from
// the app itself, only visited directly by Pawan with the key in the URL.
//
// SIMPLEST USAGE — bookmark this ONE link, nothing else to remember:
//   /.netlify/functions/admin?key=ADMIN_KEY
// That page shows everyone registered, and has a form right on it to grant
// someone access — just type an email and click the button, no URL editing.
//
// Advanced/manual usage still works too, if you ever want to link directly:
//   Grant/extend N months of access (adds on top of existing access if any):
//     /.netlify/functions/admin?key=ADMIN_KEY&action=grant&email=x@gmail.com&months=1
//   List everyone who has ever registered, and their access status:
//     /.netlify/functions/admin?key=ADMIN_KEY&action=list
const { getStore } = require("@netlify/blobs");

function normalizeEmail(email) {
  return (email || "").trim().toLowerCase();
}
function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

async function getUserRows(profileStore, subStore) {
  const { blobs } = await profileStore.list({ prefix: "profile-" });
  const rows = [];
  for (const b of blobs) {
    const record = await profileStore.get(b.key, { type: "json" });
    if (!record) continue;
    const email = record.email || b.key.replace("profile-", "");
    const sub = await subStore.get(`sub-${email}`, { type: "json" });
    const activeNow = !!(sub && sub.until && new Date(sub.until) > new Date());
    rows.push({
      email,
      name: record.profile && record.profile.name,
      registeredAt: record.savedAt,
      subUntil: sub && sub.until,
      subPlan: sub && sub.plan,
      activeNow,
    });
  }
  rows.sort((a, b) => (a.registeredAt < b.registeredAt ? 1 : -1));
  return rows;
}

function renderDashboard(rows, key, banner) {
  const rowsHtml = rows.map(r => `<tr>
    <td>${escapeHtml(r.email)}</td>
    <td>${escapeHtml(r.name || "")}</td>
    <td>${r.registeredAt ? new Date(r.registeredAt).toLocaleString() : ""}</td>
    <td>${r.activeNow ? `<span style="color:#166534;font-weight:700">✓ until ${new Date(r.subUntil).toLocaleDateString()}</span>` : `<span style="color:#A8A29E">—</span>`}</td>
    <td>${escapeHtml(r.subPlan || "")}</td>
  </tr>`).join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Vaara — Admin</title>
  <style>
    body{font-family:-apple-system,sans-serif;max-width:900px;margin:40px auto;padding:0 20px;color:#1C1917}
    h1{font-size:22px}
    table{width:100%;border-collapse:collapse;font-size:13px;margin-top:16px}
    td,th{padding:6px 10px;border-bottom:1px solid #E7E5E4;text-align:left}
    .card{background:#FAFAF8;border:1px solid #E7E5E4;border-radius:12px;padding:16px;margin:16px 0}
    input,button{font-size:14px;padding:8px 10px;border-radius:8px;border:1px solid #DADCE0}
    button{background:#C2410C;color:#fff;border:none;font-weight:700;cursor:pointer}
    label{font-size:12px;color:#78716C;display:block;margin-bottom:3px}
    .banner{background:#DCFCE7;border:1px solid #166534;border-radius:8px;padding:10px 14px;margin-bottom:16px;font-size:13px}
  </style></head><body>
  <h1>🥘 Vaara — Admin</h1>
  ${banner ? `<div class="banner">${banner}</div>` : ""}
  <div style="background:#FAFAF8;border:1px solid #E7E5E4;border-radius:12px;padding:20px;text-align:center;margin-bottom:16px">
    <div style="font-size:42px;font-weight:900;color:#C2410C;line-height:1">${rows.length}</div>
    <div style="font-size:13px;color:#78716C;font-weight:600">total registered users</div>
  </div>
  <div class="card">
    <div style="font-weight:800;margin-bottom:10px">Grant or extend access</div>
    <form method="GET" action="" style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap">
      <input type="hidden" name="key" value="${escapeHtml(key)}">
      <input type="hidden" name="action" value="grant">
      <div><label>Email</label><input type="email" name="email" placeholder="person@gmail.com" required style="width:220px"></div>
      <div><label>Months to add</label><input type="number" name="months" value="1" min="0.5" step="0.5" style="width:80px"></div>
      <button type="submit">Grant access</button>
    </form>
  </div>
  <div style="color:#78716C;font-size:13px">Everyone who has ever completed onboarding (${rows.length} total), and whether they currently have granted paid access.</div>
  <table><tr><th>Email</th><th>Name</th><th>Registered</th><th>Access</th><th>Plan</th></tr>${rowsHtml}</table>
  <p style="margin-top:20px"><a href="/.netlify/functions/stats?key=${encodeURIComponent(key)}" style="color:#C2410C;font-size:13px">View full funnel/activity stats →</a></p>
  </body></html>`;
}

exports.handler = async function (event, context) {
  const params = event.queryStringParameters || {};
  const ADMIN_KEY = process.env.ADMIN_KEY;
  if (!ADMIN_KEY || params.key !== ADMIN_KEY) {
    return { statusCode: 403, body: "Forbidden. Add ?key=YOUR_ADMIN_KEY (set in Netlify env vars)." };
  }

  const profileStore = getStore({ name: "vaara-profiles", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
  const subStore = getStore({ name: "vaara-subscriptions", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });

  if (params.action === "grant") {
    const email = normalizeEmail(params.email);
    const months = parseFloat(params.months || "1");
    if (!email || !email.includes("@")) return { statusCode: 400, body: "Missing or invalid ?email=" };
    if (!months || months <= 0) return { statusCode: 400, body: "Missing or invalid ?months=" };
    try {
      // Extend from whichever is later: their current access-until date, or
      // today — so granting a month to someone already covered adds on top
      // instead of resetting the clock back to today+1month.
      const existing = await subStore.get(`sub-${email}`, { type: "json" });
      const base = (existing && existing.until && new Date(existing.until) > new Date())
        ? new Date(existing.until)
        : new Date();
      // setMonth() ignores the fraction, so 0.5 months used to add nothing (and still showed "Granted"). Whole months
      // stay calendar months; a part-month adds days (30 per month).
      if (Number.isInteger(months)) base.setMonth(base.getMonth() + months);
      else base.setDate(base.getDate() + Math.round(months * 30));
      const record = {
        email,
        until: base.toISOString(),
        plan: params.plan || (existing && existing.plan) || "granted",
        grantedAt: new Date().toISOString(),
      };
      await subStore.setJSON(`sub-${email}`, record);
      // Redirect back to the dashboard so the grant form and the updated
      // table both show in one place — feels like one page, not two.
      const rows = await getUserRows(profileStore, subStore);
      const banner = `✅ Granted. <b>${escapeHtml(email)}</b> now has access until <b>${base.toDateString()}</b>. They'll pick this up automatically next time they sign in — no action needed on their end.`;
      return { statusCode: 200, headers: { "Content-Type": "text/html" }, body: renderDashboard(rows, params.key, banner) };
    } catch (e) {
      return { statusCode: 500, body: "Storage failed: " + e.message };
    }
  }

  if (params.action === "list") {
    try {
      const rows = await getUserRows(profileStore, subStore);
      return { statusCode: 200, headers: { "Content-Type": "text/html" }, body: renderDashboard(rows, params.key, null) };
    } catch (e) {
      return { statusCode: 500, body: "Storage failed: " + e.message };
    }
  }

  // No action specified (or action=dashboard) — the simple, default view.
  try {
    const rows = await getUserRows(profileStore, subStore);
    return { statusCode: 200, headers: { "Content-Type": "text/html" }, body: renderDashboard(rows, params.key, null) };
  } catch (e) {
    return { statusCode: 500, body: "Storage failed: " + e.message };
  }
};
