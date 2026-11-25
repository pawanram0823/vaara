// The service worker answers a picture shared into Vaara: files go to a small inbox, text and links
// ride along in the address, and the person lands on the Saved page. Run in a fake worker scope.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function loadWorker() {
  const handlers = {}, store = {};
  const caches = {
    async open(name) { store[name] = store[name] || {}; return { async put(k, r) { store[name][k] = r; }, async add() {}, async match() {}, async keys() { return Object.keys(store[name]); } }; },
    async match() { return undefined; },
  };
  const self = { addEventListener: (t, fn) => { handlers[t] = fn; }, skipWaiting() {}, clients: { claim() {} }, registration: {}, location: { origin: "https://getvaara.com" } };
  const ctx = vm.createContext({ self, caches, Response, Request, URL, URLSearchParams, FormData, File, fetch: async () => { throw new Error("offline"); }, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8"), ctx);
  return { handlers, store };
}
async function share(w, form) {
  const request = new Request("https://getvaara.com/share-target", { method: "POST", body: form });
  let p; await w.handlers.fetch({ request, respondWith: (x) => { p = x; } });
  assert.ok(p, "the worker answered the share");
  return p;
}

test("a shared picture goes to the inbox and the person is sent to Saved", async () => {
  const w = loadWorker();
  const form = new FormData();
  form.append("media", new File([Buffer.from("png-bytes")], "circular 1.png", { type: "image/png" }));
  form.append("text", "from the class group");
  const res = await share(w, form);
  assert.strictEqual(res.status, 303);
  const loc = new URL(res.headers.get("location"), "https://getvaara.com");
  assert.strictEqual(loc.pathname, "/saved");
  assert.strictEqual(loc.searchParams.get("files"), "1");
  assert.strictEqual(loc.searchParams.get("text"), "from the class group");
  const [key] = Object.keys(w.store["vaara-share-inbox"]);
  const stored = w.store["vaara-share-inbox"][key];
  assert.strictEqual(stored.headers.get("content-type"), "image/png");
  assert.strictEqual(decodeURIComponent(stored.headers.get("x-file-name")), "circular 1.png");
  assert.strictEqual(Buffer.from(await stored.arrayBuffer()).toString(), "png-bytes");
});

test("a shared link with no file passes through in the address and stores nothing", async () => {
  const w = loadWorker();
  const form = new FormData(); form.append("url", "https://instagram.com/reel/abc"); form.append("title", "Reel");
  const res = await share(w, form);
  const loc = new URL(res.headers.get("location"), "https://getvaara.com");
  assert.strictEqual(loc.searchParams.get("url"), "https://instagram.com/reel/abc");
  assert.strictEqual(loc.searchParams.get("files"), null);
  assert.ok(!w.store["vaara-share-inbox"] || !Object.keys(w.store["vaara-share-inbox"]).length);
});

test("a broken share still lands on Saved, and ordinary page loads are untouched", async () => {
  const w = loadWorker();
  const bad = new Request("https://getvaara.com/share-target", { method: "POST", body: "not a form", headers: { "content-type": "text/plain" } });
  let p; await w.handlers.fetch({ request: bad, respondWith: (x) => { p = x; } });
  assert.strictEqual((await p).status, 303);
  let answered = false;
  await w.handlers.fetch({ request: new Request("https://getvaara.com/api/x", { method: "POST", body: "{}" }), respondWith: () => { answered = true; } });
  assert.strictEqual(answered, false, "other POSTs go straight to the network");
});
