// Tapping a Vaara notification: it must open the page it was about, on the phone's own Vaara address.
// Runs sw.js's notificationclick handler with a fake service worker.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");

function makeClient(url) {
  const c = { url, focused: 0, messages: [], navigated: [] };
  c.focus = async () => { c.focused++; return c; };
  c.postMessage = m => c.messages.push(m);
  c.navigate = async u => { c.navigated.push(u); c.url = u; return c; };
  return c;
}
async function tap(origin, url, open, { openWindowFails } = {}) {
  const handlers = {}, opened = [];
  const clients = (open || []).map(makeClient);
  const self = {
    location: new URL(origin + "/sw.js"),
    registration: { scope: origin + "/" },
    addEventListener: (t, fn) => { handlers[t] = fn; },
    clients: {
      matchAll: async () => clients,
      openWindow: async u => { opened.push(u); return openWindowFails ? null : makeClient(u); },
    },
    caches: {},
  };
  vm.runInNewContext(SRC, { self, URL, caches: {}, fetch: () => Promise.reject(new Error("no")), Response: function () {}, console });
  let done;
  handlers.notificationclick({ notification: { close() {}, data: { url } }, waitUntil: p => { done = p; } });
  await done;
  return { opened, clients };
}

test("a reminder with a getvaara.com link opens on the old vaaram.netlify.app address when the phone signed up there", async () => {
  const r = await tap("https://vaaram.netlify.app", "https://getvaara.com/parentplanner?from=reminder&go=yourday");
  assert.deepStrictEqual(r.opened, ["https://vaaram.netlify.app/parentplanner?from=reminder&go=yourday"]);
});

test("a reminder with a path opens on the phone's own address", async () => {
  const r = await tap("https://getvaara.com", "/parentplanner?from=reminder");
  assert.deepStrictEqual(r.opened, ["https://getvaara.com/parentplanner?from=reminder"]);
});

test("another Vaara page being open does not swallow the tap: the class page still opens", async () => {
  const r = await tap("https://getvaara.com", "/parentplanner?from=reminder", ["https://getvaara.com/2027"]);
  assert.deepStrictEqual(r.opened, ["https://getvaara.com/parentplanner?from=reminder"]);
  assert.strictEqual(r.clients[0].focused, 0);
});

test("the cook reminder with Vaara already open: focuses it and tells it, no reload", async () => {
  const r = await tap("https://getvaara.com", "/?open=cook", ["https://getvaara.com/"]);
  assert.deepStrictEqual(r.opened, []);
  assert.strictEqual(r.clients[0].focused, 1);
  assert.strictEqual(JSON.stringify(r.clients[0].messages), JSON.stringify([{ type: "notification-click", url: "https://getvaara.com/?open=cook" }]));
  assert.deepStrictEqual(r.clients[0].navigated, []);
});

test("class page already open: brought up and moved to the reminder's view", async () => {
  const r = await tap("https://getvaara.com", "/parentplanner?from=reminder&go=yourday", ["https://getvaara.com/parentplanner"]);
  assert.deepStrictEqual(r.opened, []);
  assert.strictEqual(r.clients[0].focused, 1);
  assert.deepStrictEqual(r.clients[0].navigated, ["https://getvaara.com/parentplanner?from=reminder&go=yourday"]);
});

test("if a new window cannot be opened, an open Vaara page is taken over instead of a dead tap", async () => {
  const r = await tap("https://getvaara.com", "/parentplanner?from=reminder", ["https://getvaara.com/2027"], { openWindowFails: true });
  assert.deepStrictEqual(r.clients[0].navigated, ["https://getvaara.com/parentplanner?from=reminder"]);
});

test("every reminder the server sends uses a path, not a full getvaara.com address", () => {
  const dir = path.join(__dirname, "..", "netlify", "functions");
  ["parent-reminders.js", "send-push-reminders.js", "parent-broadcast.js", "parent-reminder-test.js", "carpool.js"].forEach(f => {
    const s = fs.readFileSync(path.join(dir, f), "utf8");
    assert.ok(!/url: "https:\/\/getvaara\.com/.test(s), f + " sends a full address");
  });
});
