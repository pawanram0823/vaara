// ═══════ FEEDBACK FORM — collect + read early-user responses ═══════
// POST: stores a feedback submission (from feedback.html)
// GET with ?key=ADMIN_KEY: lists all submissions, newest first — so
// there's one place to read all three (or more) replies instead of
// digging through email.
const { getStore } = require("@netlify/blobs");

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

exports.handler = async (event) => {
  const store = getStore({ name: "vaara-feedback", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });

  if (event.httpMethod === "GET") {
    const ADMIN_KEY = process.env.ADMIN_KEY;
    const key = (event.queryStringParameters || {}).key;
    if (!ADMIN_KEY || key !== ADMIN_KEY) {
      return { statusCode: 403, body: "Forbidden. Add ?key=YOUR_ADMIN_KEY" };
    }
    const { blobs } = await store.list();
    const entries = await Promise.all(blobs.map(b => store.get(b.key, { type: "json" })));
    entries.sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));
    const rows = entries.map(e => `
      <div style="border:1px solid #ddd;border-radius:10px;padding:16px;margin-bottom:14px;font-family:sans-serif">
        <div style="font-size:12px;color:#888;margin-bottom:8px">${escapeHtml(e.submittedAt)} — ${escapeHtml(e.email) || "no email given"}</div>
        <p><b>How they currently plan meals:</b> ${escapeHtml(e.currentPlanning) || "—"}</p>
        <p><b>What's worked:</b> ${escapeHtml(e.worked) || "—"}</p>
        <p><b>What's been annoying:</b> ${escapeHtml(e.annoying) || "—"}</p>
        <p><b>What's missing:</b> ${escapeHtml(e.missing) || "—"}</p>
        <p><b>Thoughts on price:</b> ${escapeHtml(e.priceThought) || "—"}</p>
        <p><b>Open to a quick call:</b> ${escapeHtml(e.callAvailable) || "—"}</p>
      </div>`).join("");
    return {
      statusCode: 200,
      headers: { "Content-Type": "text/html" },
      body: `<html><body style="max-width:700px;margin:40px auto;padding:0 16px">
        <h2 style="font-family:sans-serif">Vaara feedback (${entries.length})</h2>
        ${rows || "<p>No responses yet.</p>"}
      </body></html>`,
    };
  }

  if (event.httpMethod === "POST") {
    try {
      const data = JSON.parse(event.body || "{}");
      const submittedAt = new Date().toISOString();
      const key = `fb-${submittedAt}-${(data.email || "anon").replace(/[^a-z0-9]/gi, "")}`;
      await store.set(key, JSON.stringify({ ...data, submittedAt }));
      return { statusCode: 200, body: JSON.stringify({ ok: true }) };
    } catch (err) {
      return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
    }
  }

  return { statusCode: 405, body: "Method not allowed" };
};
