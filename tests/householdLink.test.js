const { test } = require("node:test");
const assert = require("node:assert");
const Module = require("module");

// Mock @netlify/blobs in-memory, now including list() since household-link
// scans link records by prefix (unlike household-memory, which only needed
// get/setJSON).
const fakeStores = {};
function fakeGetStore({ name }) {
  if (!fakeStores[name]) fakeStores[name] = {};
  const data = fakeStores[name];
  return {
    async get(key) {
      return data[key] !== undefined ? data[key] : null;
    },
    async setJSON(key, value) {
      data[key] = value;
    },
    async list({ prefix }) {
      const blobs = Object.keys(data)
        .filter(k => k.startsWith(prefix))
        .map(k => ({ key: k }));
      return { blobs };
    },
  };
}
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "@netlify/blobs") return { getStore: fakeGetStore };
  return originalRequire.apply(this, arguments);
};
const { handler } = require("../netlify/functions/household-link.js");
Module.prototype.require = originalRequire;

const ORIGIN_HEADERS = { origin: "https://vaaram.netlify.app" };

function post(body) {
  return handler({ httpMethod: "POST", headers: ORIGIN_HEADERS, body: JSON.stringify(body) });
}
function get(action, params) {
  return handler({ httpMethod: "GET", headers: ORIGIN_HEADERS, queryStringParameters: { action, ...params } });
}

test("rejects requests from a disallowed origin", async () => {
  const res = await handler({ httpMethod: "GET", headers: { origin: "https://evil.example.com" }, queryStringParameters: { action: "list", email: "a@b.com" } });
  assert.strictEqual(res.statusCode, 403);
});

test("THE CRITICAL CASE: an unlinked email must never get another account's diet", async () => {
  // No invite, no accept -- these two accounts have zero relationship.
  const res = await get("info", { forEmail: "private@example.com", requestingEmail: "stranger@example.com" });
  assert.strictEqual(res.statusCode, 403);
  const body = JSON.parse(res.body);
  assert.ok(!body.diet);
});

test("a PENDING (not yet accepted) invite must not expose diet either", async () => {
  await post({ action: "invite", fromEmail: "amma@example.com", toEmail: "child@example.com" });
  // Deliberately not accepting it -- still pending.
  const res = await get("info", { forEmail: "amma@example.com", requestingEmail: "child@example.com" });
  assert.strictEqual(res.statusCode, 403);
});

test("full invite -> accept -> diet flow works end to end", async () => {
  const fromEmail = "parent1@example.com";
  const toEmail = "child1@example.com";

  const inviteRes = await post({ action: "invite", fromEmail, toEmail });
  assert.strictEqual(inviteRes.statusCode, 200);
  const { token } = JSON.parse(inviteRes.body);
  assert.ok(token && token.length > 10);

  const acceptRes = await post({ action: "accept", token, acceptingEmail: toEmail });
  assert.strictEqual(acceptRes.statusCode, 200);

  // Seed a profile for the inviter directly in the mock profile store,
  // same shape profile.js actually writes.
  fakeStores["vaara-profiles"] = fakeStores["vaara-profiles"] || {};
  fakeStores["vaara-profiles"][`profile-${fromEmail}`] = { email: fromEmail, profile: { diet: "jain" } };

  const dietRes = await get("info", { forEmail: fromEmail, requestingEmail: toEmail });
  assert.strictEqual(dietRes.statusCode, 200);
  const dietBody = JSON.parse(dietRes.body);
  assert.strictEqual(dietBody.diet, "jain");
});

test("info also returns the linked person's name, not just diet -- a bare email isn't useful in a UI chip", async () => {
  const fromEmail = "namedparent@example.com";
  const toEmail = "namedchild@example.com";
  const inviteRes = await post({ action: "invite", fromEmail, toEmail });
  const { token } = JSON.parse(inviteRes.body);
  await post({ action: "accept", token, acceptingEmail: toEmail });

  fakeStores["vaara-profiles"] = fakeStores["vaara-profiles"] || {};
  fakeStores["vaara-profiles"][`profile-${fromEmail}`] = { email: fromEmail, profile: { diet: "vegetarian", name: "Amma" } };

  const res = await get("info", { forEmail: fromEmail, requestingEmail: toEmail });
  const body = JSON.parse(res.body);
  assert.strictEqual(body.name, "Amma");
  assert.strictEqual(body.diet, "vegetarian");
});

test("a token can't be accepted by a different email than it was addressed to", async () => {
  const inviteRes = await post({ action: "invite", fromEmail: "a2@example.com", toEmail: "b2@example.com" });
  const { token } = JSON.parse(inviteRes.body);
  const wrongAcceptRes = await post({ action: "accept", token, acceptingEmail: "someone-else@example.com" });
  assert.strictEqual(wrongAcceptRes.statusCode, 404);
});

test("linking is bidirectional -- once accepted, diet works in both directions", async () => {
  const fromEmail = "p3@example.com";
  const toEmail = "c3@example.com";
  const inviteRes = await post({ action: "invite", fromEmail, toEmail });
  const { token } = JSON.parse(inviteRes.body);
  await post({ action: "accept", token, acceptingEmail: toEmail });

  fakeStores["vaara-profiles"] = fakeStores["vaara-profiles"] || {};
  fakeStores["vaara-profiles"][`profile-${toEmail}`] = { email: toEmail, profile: { diet: "vegan" } };

  // The person who was INVITED can also look up the INVITER's linked
  // relationship in reverse -- checking the child's diet is visible to
  // the parent, not just the other way around.
  const res = await get("info", { forEmail: toEmail, requestingEmail: fromEmail });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(JSON.parse(res.body).diet, "vegan");
});

test("can't invite an account to link with itself", async () => {
  const res = await post({ action: "invite", fromEmail: "same@example.com", toEmail: "same@example.com" });
  assert.strictEqual(res.statusCode, 400);
});

test("list returns only accepted links, not pending ones", async () => {
  const email = "list-test@example.com";
  await post({ action: "invite", fromEmail: email, toEmail: "pending-only@example.com" });
  const inviteRes2 = await post({ action: "invite", fromEmail: email, toEmail: "accepted-one@example.com" });
  const { token } = JSON.parse(inviteRes2.body);
  await post({ action: "accept", token, acceptingEmail: "accepted-one@example.com" });

  const res = await get("list", { email });
  const body = JSON.parse(res.body);
  assert.ok(body.linked.includes("accepted-one@example.com"));
  assert.ok(!body.linked.includes("pending-only@example.com"));
});
