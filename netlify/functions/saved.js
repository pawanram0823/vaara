// A shared "saved" inbox for a family: links, recipes, events, pictures and PDFs they
// want to keep instead of losing them in a WhatsApp scroll. Stored per family id so a
// couple (Pawan and Vidya) can feed and see the same list.
//
//   GET  ?fam=<id>                         -> { items: [...] }
//   GET  ?fam=<id>&file=<itemId>           -> the saved picture or PDF itself
//   POST { fam, url, text, title }         -> add an item, returns { items }
//   POST { fam, file:{name,type,data} }    -> add a picture or PDF (data is base64), returns { items }
//   POST { fam, action:"remove", id }      -> remove an item (and its file), returns { items }
//   POST { fam, action:"setRead", id, read } -> keep what the reader found on an item, returns { items }
const { getStore } = require("@netlify/blobs");

const MAX_ITEMS = 300;
const FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];
const MAX_FILE_BYTES = 4000000; // a function request tops out near 6 MB, and base64 adds a third
const MAX_FILE_B64 = 5400000;

function opts(name) { return { name, siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN }; }
function store() { return getStore(opts("vaara-saved")); }
function fileStore() { return getStore(opts("vaara-saved-files")); }
function cleanFam(s) { return String(s || "").replace(/[^a-z0-9]/gi, "").slice(0, 32); }
function cleanId(s) { return String(s || "").replace(/[^a-z0-9]/gi, "").slice(0, 40); }
function clean(s, max) { return String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max); }
function reply(code, obj) {
  return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) };
}
// What the reader found: a short line and dated entries, each checked before it is kept.
function cleanRead(r) {
  if (!r || typeof r !== "object") return null;
  const events = (Array.isArray(r.events) ? r.events : []).slice(0, 30).map((e) => ({
    title: clean(e && e.title, 80),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(e && e.date)) ? String(e.date) : "",
    endDate: /^\d{4}-\d{2}-\d{2}$/.test(String(e && e.endDate)) ? String(e.endDate) : null,
    start: /^\d{2}:\d{2}$/.test(String(e && e.start)) ? String(e.start) : null,
    end: /^\d{2}:\d{2}$/.test(String(e && e.end)) ? String(e.end) : null,
  })).filter((e) => e.title && e.date);
  return { events, notes: clean(r.notes, 300), added: !!r.added, at: Date.now() };
}

exports.handler = async (event) => {
  const st = store();

  if (event.httpMethod === "GET") {
    const q = event.queryStringParameters || {};
    const fam = cleanFam(q.fam);
    if (!fam) return reply(400, { error: "missing fam" });
    const rec = (await st.get(fam, { type: "json" })) || { items: [] };

    if (q.file) {
      const id = cleanId(q.file);
      const item = (rec.items || []).find((it) => it.id === id && it.file);
      if (!item) return reply(404, { error: "not found" });
      const bytes = await fileStore().get(fam + "/" + id, { type: "arrayBuffer" });
      if (!bytes) return reply(404, { error: "not found" });
      return {
        statusCode: 200,
        isBase64Encoded: true,
        headers: { "Content-Type": item.file.type, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
        body: Buffer.from(bytes).toString("base64"),
      };
    }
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
      const id = cleanId(body.id);
      const gone = rec.items.find((it) => it.id === id);
      rec.items = rec.items.filter((it) => it.id !== id);
      await st.setJSON(fam, rec);
      if (gone && gone.file) { try { await fileStore().delete(fam + "/" + id); } catch (e) {} }
      return reply(200, { items: rec.items });
    }

    if (body.action === "setRead") {
      const item = rec.items.find((it) => it.id === cleanId(body.id));
      const read = cleanRead(body.read);
      if (!item || !read) return reply(400, { error: "nothing to keep" });
      item.read = read;
      await st.setJSON(fam, rec);
      return reply(200, { items: rec.items });
    }

    // Add. Accept a picture or PDF, a url and/or free text (what the share sheet or a paste gives).
    const url = clean(body.url, 2000);
    const text = clean(body.text, 2000);
    const title = clean(body.title, 300);

    let fileMeta = null, bytes = null;
    if (body.file) {
      const f = body.file;
      const type = String(f.type || "").toLowerCase();
      const data = String(f.data || "");
      if (!FILE_TYPES.includes(type)) return reply(400, { error: "That kind of file can't be saved. Pictures and PDFs only." });
      if (!data || data.length > MAX_FILE_B64 || !/^[A-Za-z0-9+/=]+$/.test(data)) return reply(400, { error: "That file is too big. 4 MB at most." });
      bytes = Buffer.from(data, "base64");
      if (!bytes.length || bytes.length > MAX_FILE_BYTES) return reply(400, { error: "That file is too big. 4 MB at most." });
      fileMeta = { type, name: clean(f.name, 120) || (type === "application/pdf" ? "Document.pdf" : "Picture"), size: bytes.length };
    }
    if (!url && !text && !title && !fileMeta) return reply(400, { error: "nothing to save" });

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
    if (fileMeta) {
      await fileStore().set(fam + "/" + item.id, new Uint8Array(bytes).buffer);
      item.file = fileMeta;
    }
    rec.items.unshift(item);
    const dropped = rec.items.length > MAX_ITEMS ? rec.items.slice(MAX_ITEMS) : [];
    if (dropped.length) rec.items = rec.items.slice(0, MAX_ITEMS);
    await st.setJSON(fam, rec);
    for (const d of dropped) { if (d.file) { try { await fileStore().delete(fam + "/" + d.id); } catch (e) {} } }
    return reply(200, { items: rec.items, id: item.id });
  }

  return reply(405, { error: "method not allowed" });
};
