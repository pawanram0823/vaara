// A shared "saved" inbox for a family: links, recipes and events they want to
// keep instead of losing them in a WhatsApp scroll. Stored per family id so a
// couple (Pawan and Vidya) can feed and see the same list.
//
//   GET  ?fam=<id>                         -> { items: [...] }
//   POST { fam, url, text, title }         -> add an item, returns { items }
//   POST { fam, action:"remove", id }      -> remove an item, returns { items }
const { getStore } = require("@netlify/blobs");

const MAX_ITEMS = 300;

function store() {
  return getStore({ name: "vaara-saved", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
}
function cleanFam(s) { return String(s || "").replace(/[^a-z0-9]/gi, "").slice(0, 32); }
function clean(s, max) { return String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max); }
function reply(code, obj) {
  return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) };
}

exports.handler = async (event) => {
  const st = store();

  if (event.httpMethod === "GET") {
    const fam = cleanFam((event.queryStringParameters || {}).fam);
    if (!fam) return reply(400, { error: "missing fam" });
    const rec = (await st.get(fam, { type: "json" })) || { items: [] };
    return reply(200, { items: rec.items || [] });
  }

  if (event.httpMethod === "POST") {
    let body;
    try { body = JSON.parse(event.body || "{}"); } catch (e) { return reply(400, { error: "bad json" }); }
    const fam = cleanFam(body.fam);
    if (!fam) return reply(400, { error: "missing fam" });

    const rec = (await st.get(fam, { type: "json" })) || { items: [] };
    rec.items = rec.items || [];

    if (body.action === "remove") {
      const id = clean(body.id, 40);
      rec.items = rec.items.filter((it) => it.id !== id);
      await st.setJSON(fam, rec);
      return reply(200, { items: rec.items });
    }

    // Add. Accept a url and/or free text (what the share sheet or a paste gives).
    const url = clean(body.url, 2000);
    const text = clean(body.text, 2000);
    const title = clean(body.title, 300);
    if (!url && !text && !title) return reply(400, { error: "nothing to save" });

    // If the text is itself a URL (common from share sheets), lift it out.
    let finalUrl = url;
    let finalText = text;
    if (!finalUrl) {
      const m = text.match(/https?:\/\/\S+/);
      if (m) { finalUrl = m[0]; finalText = text.replace(m[0], "").replace(/\s+/g, " ").trim(); }
    }

    const item = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      url: finalUrl || "",
      title: title || "",
      text: finalText || "",
      ts: Date.now(),
      status: "new",
    };
    rec.items.unshift(item);
    if (rec.items.length > MAX_ITEMS) rec.items = rec.items.slice(0, MAX_ITEMS);
    await st.setJSON(fam, rec);
    return reply(200, { items: rec.items });
  }

  return reply(405, { error: "method not allowed" });
};
