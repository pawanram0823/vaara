// The family "Saved" inbox: links and text as before, plus pictures and PDFs shared in from
// WhatsApp or Instagram. Blobs are an in-memory fake; no network.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");

const stores = {};
function fakeGetStore({ name }) {
  if (!stores[name]) stores[name] = {};
  const d = stores[name];
  return {
    async get(k, o) {
      if (d[k] === undefined) return null;
      if (o && o.type === "arrayBuffer") return d[k];
      return JSON.parse(JSON.stringify(d[k]));
    },
    async setJSON(k, v) { d[k] = JSON.parse(JSON.stringify(v)); },
    async set(k, v) { d[k] = v; },
    async delete(k) { delete d[k]; },
  };
}
const orig = Module.prototype.require;
Module.prototype.require = function (id) { return id === "@netlify/blobs" ? { getStore: fakeGetStore } : orig.apply(this, arguments); };
const saved = require("../netlify/functions/saved.js");
Module.prototype.require = orig;

const post = (b) => saved.handler({ httpMethod: "POST", body: JSON.stringify(b) });
const get = (q) => saved.handler({ httpMethod: "GET", queryStringParameters: q });
const json = (r) => JSON.parse(r.body);
// 1x1 transparent PNG
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

test("a link and plain text still save, and a url inside text is lifted out", async () => {
  const r = json(await post({ fam: "famone", text: "Recipe https://example.com/dal tonight" }));
  assert.strictEqual(r.items.length, 1);
  assert.strictEqual(r.items[0].url, "https://example.com/dal");
  assert.strictEqual(r.items[0].text, "Recipe tonight");
});

test("a picture saves with its file, comes back byte for byte with the right type, and has no file on plain items", async () => {
  const r = await post({ fam: "famtwo", file: { name: "circular.png", type: "image/png", data: PNG } });
  assert.strictEqual(r.statusCode, 200, r.body);
  const body = json(r);
  const item = body.items[0];
  assert.deepStrictEqual([item.file.type, item.file.name], ["image/png", "circular.png"]);
  assert.strictEqual(body.id, item.id);
  const f = await get({ fam: "famtwo", file: item.id });
  assert.strictEqual(f.statusCode, 200);
  assert.strictEqual(f.headers["Content-Type"], "image/png");
  assert.strictEqual(f.isBase64Encoded, true);
  assert.strictEqual(f.body, PNG, "the same bytes come back");
  const other = json(await post({ fam: "famtwo", text: "just a note" }));
  assert.strictEqual(other.items.find((i) => i.text === "just a note").file, undefined);
});

test("a PDF saves; other kinds of file, bad data and oversize files are refused without touching the list", async () => {
  const pdf = Buffer.from("%PDF-1.4 hello").toString("base64");
  assert.strictEqual((await post({ fam: "famthree", file: { name: "a.pdf", type: "application/pdf", data: pdf } })).statusCode, 200);
  const before = json(await get({ fam: "famthree" })).items.length;
  const exe = await post({ fam: "famthree", file: { name: "x.exe", type: "application/x-msdownload", data: PNG } });
  assert.strictEqual(exe.statusCode, 400); assert.match(json(exe).error, /Pictures and PDFs only/);
  assert.strictEqual((await post({ fam: "famthree", file: { name: "bad.png", type: "image/png", data: "not base64 !!" } })).statusCode, 400);
  const big = Buffer.alloc(4100000, 1).toString("base64");
  const tooBig = await post({ fam: "famthree", file: { name: "big.png", type: "image/png", data: big } });
  assert.strictEqual(tooBig.statusCode, 400); assert.match(json(tooBig).error, /4 MB/);
  assert.strictEqual(json(await get({ fam: "famthree" })).items.length, before, "nothing was added");
});

test("a file is only served to the family that saved it, and removing the item removes the file", async () => {
  const id = json(await post({ fam: "famfour", file: { name: "p.png", type: "image/png", data: PNG } })).id;
  assert.strictEqual((await get({ fam: "someoneelse", file: id })).statusCode, 404);
  assert.strictEqual((await get({ fam: "famfour", file: id })).statusCode, 200);
  await post({ fam: "famfour", action: "remove", id });
  assert.strictEqual((await get({ fam: "famfour", file: id })).statusCode, 404);
  assert.strictEqual(stores["vaara-saved-files"]["famfour/" + id], undefined, "the stored bytes are gone too");
});

test("what the reader found is kept after checking each entry", async () => {
  const id = json(await post({ fam: "famfive", file: { name: "p.png", type: "image/png", data: PNG } })).id;
  const r = json(await post({ fam: "famfive", action: "setRead", id, read: { events: [
    { title: "Sports Day", date: "2026-12-05", start: "09:00", end: "bad" },
    { title: "No date here", date: "soon" },
    { title: "<b>PTM</b>", date: "2026-12-09" },
  ], notes: "x" } }));
  const read = r.items[0].read;
  assert.deepStrictEqual(read.events.map((e) => e.title), ["Sports Day", "<b>PTM</b>"], "undated entries are dropped");
  assert.strictEqual(read.events[0].end, null, "a bad time is dropped, not kept");
  assert.strictEqual((await post({ fam: "famfive", action: "setRead", id: "nope", read: { events: [] } })).statusCode, 400);
});
