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

// Every action now acts AS one email and has to prove it. "Proving" here is the owner key a claimed profile carries
// (the server hands it out after a Google sign-in; see _auth.js). seed() makes a claimed profile; as() is the header.
const keyOf = (email) => "key-" + email;
function seed(email, profile) {
  fakeStores["vaara-profiles"] = fakeStores["vaara-profiles"] || {};
  fakeStores["vaara-profiles"][`profile-${email}`] = { email, profile: profile || {}, ownerKey: keyOf(email) };
}
const as = (email) => ({ ...ORIGIN_HEADERS, "x-vaara-key": keyOf(email) });

function post(body, asEmail) {
  return handler({ httpMethod: "POST", headers: asEmail ? as(asEmail) : ORIGIN_HEADERS, body: JSON.stringify(body) });
}
function get(action, params, asEmail) {
  return handler({ httpMethod: "GET", headers: asEmail ? as(asEmail) : ORIGIN_HEADERS, queryStringParameters: { action, ...params } });
}

test("rejects requests from a disallowed origin", async () => {
  const res = await handler({ httpMethod: "GET", headers: { origin: "https://evil.example.com" }, queryStringParameters: { action: "list", email: "a@b.com" } });
  assert.strictEqual(res.statusCode, 403);
});

test("THE CRITICAL CASE: an unlinked email must never get another account's diet", async () => {
  // No invite, no accept -- these two accounts have zero relationship. The stranger is signed in, but not linked.
  seed("private@example.com", { diet: "jain" });
  seed("stranger@example.com");
  const res = await get("info", { forEmail: "private@example.com", requestingEmail: "stranger@example.com" }, "stranger@example.com");
  assert.strictEqual(res.statusCode, 403);
  assert.ok(!JSON.parse(res.body).diet);
});

test("a PENDING (not yet accepted) invite must not expose diet either", async () => {
  seed("amma@example.com", { diet: "jain" });
  seed("child@example.com");
  await post({ action: "invite", fromEmail: "amma@example.com", toEmail: "child@example.com" }, "amma@example.com");
  // Deliberately not accepting it -- still pending.
  const res = await get("info", { forEmail: "amma@example.com", requestingEmail: "child@example.com" }, "child@example.com");
  assert.strictEqual(res.statusCode, 403);
});

test("full invite -> accept -> diet flow works end to end", async () => {
  const fromEmail = "parent1@example.com", toEmail = "child1@example.com";
  seed(fromEmail, { diet: "jain" }); seed(toEmail);

  const inviteRes = await post({ action: "invite", fromEmail, toEmail }, fromEmail);
  assert.strictEqual(inviteRes.statusCode, 200);
  const { token } = JSON.parse(inviteRes.body);
  assert.ok(token && token.length > 10);

  const acceptRes = await post({ action: "accept", token, acceptingEmail: toEmail }, toEmail);
  assert.strictEqual(acceptRes.statusCode, 200);

  const dietRes = await get("info", { forEmail: fromEmail, requestingEmail: toEmail }, toEmail);
  assert.strictEqual(dietRes.statusCode, 200);
  assert.strictEqual(JSON.parse(dietRes.body).diet, "jain");
});

test("info also returns the linked person's name, not just diet -- a bare email isn't useful in a UI chip", async () => {
  const fromEmail = "namedparent@example.com", toEmail = "namedchild@example.com";
  seed(fromEmail, { diet: "vegetarian", name: "Amma" }); seed(toEmail);
  const { token } = JSON.parse((await post({ action: "invite", fromEmail, toEmail }, fromEmail)).body);
  await post({ action: "accept", token, acceptingEmail: toEmail }, toEmail);

  const body = JSON.parse((await get("info", { forEmail: fromEmail, requestingEmail: toEmail }, toEmail)).body);
  assert.strictEqual(body.name, "Amma");
  assert.strictEqual(body.diet, "vegetarian");
});

test("a token can't be accepted by a different email than it was addressed to", async () => {
  seed("a2@example.com"); seed("b2@example.com"); seed("someone-else@example.com");
  const { token } = JSON.parse((await post({ action: "invite", fromEmail: "a2@example.com", toEmail: "b2@example.com" }, "a2@example.com")).body);
  const wrong = await post({ action: "accept", token, acceptingEmail: "someone-else@example.com" }, "someone-else@example.com");
  assert.strictEqual(wrong.statusCode, 404);
});

test("linking is bidirectional -- once accepted, diet works in both directions", async () => {
  const fromEmail = "p3@example.com", toEmail = "c3@example.com";
  seed(fromEmail); seed(toEmail, { diet: "vegan" });
  const { token } = JSON.parse((await post({ action: "invite", fromEmail, toEmail }, fromEmail)).body);
  await post({ action: "accept", token, acceptingEmail: toEmail }, toEmail);
  const res = await get("info", { forEmail: toEmail, requestingEmail: fromEmail }, fromEmail);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(JSON.parse(res.body).diet, "vegan");
});

test("can't invite an account to link with itself", async () => {
  seed("same@example.com");
  const res = await post({ action: "invite", fromEmail: "same@example.com", toEmail: "same@example.com" }, "same@example.com");
  assert.strictEqual(res.statusCode, 400);
});

test("list returns only accepted links, not pending ones", async () => {
  const email = "list-test@example.com";
  seed(email); seed("pending-only@example.com"); seed("accepted-one@example.com");
  await post({ action: "invite", fromEmail: email, toEmail: "pending-only@example.com" }, email);
  const { token } = JSON.parse((await post({ action: "invite", fromEmail: email, toEmail: "accepted-one@example.com" }, email)).body);
  await post({ action: "accept", token, acceptingEmail: "accepted-one@example.com" }, "accepted-one@example.com");

  const body = JSON.parse((await get("list", { email }, email)).body);
  assert.ok(body.linked.includes("accepted-one@example.com"));
  assert.ok(!body.linked.includes("pending-only@example.com"));
});

// ---- the hole that was closed: one person playing both sides of an invite ----

test("ATTACK: you can't invite AS someone else (no proof you are them)", async () => {
  seed("victim@example.com", { diet: "jain", name: "Victim" }); seed("attacker@example.com");
  // The attacker names the victim as the inviter but can only prove their own email.
  const res = await post({ action: "invite", fromEmail: "victim@example.com", toEmail: "attacker@example.com" }, "attacker@example.com");
  assert.strictEqual(res.statusCode, 401);
  // ...and with no proof at all:
  assert.strictEqual((await post({ action: "invite", fromEmail: "victim@example.com", toEmail: "attacker@example.com" })).statusCode, 401);
});

test("ATTACK: an unproven caller can't accept an invite or read a list or diet", async () => {
  seed("v2@example.com", { diet: "jain" }); seed("a4@example.com");
  const { token } = JSON.parse((await post({ action: "invite", fromEmail: "v2@example.com", toEmail: "a4@example.com" }, "v2@example.com")).body);
  assert.strictEqual((await post({ action: "accept", token, acceptingEmail: "a4@example.com" })).statusCode, 401);
  assert.strictEqual((await get("list", { email: "v2@example.com" })).statusCode, 401);
  assert.strictEqual((await get("info", { forEmail: "v2@example.com", requestingEmail: "a4@example.com" })).statusCode, 401);
  // a wrong key is no better than none
  const bad = await handler({ httpMethod: "GET", headers: { ...ORIGIN_HEADERS, "x-vaara-key": "guess" }, queryStringParameters: { action: "list", email: "v2@example.com" } });
  assert.strictEqual(bad.statusCode, 401);
});

test("an account nobody has claimed with Google yet can't use linking (no key exists to prove it)", async () => {
  fakeStores["vaara-profiles"] = fakeStores["vaara-profiles"] || {};
  fakeStores["vaara-profiles"]["profile-legacy@example.com"] = { email: "legacy@example.com", profile: {} }; // no ownerKey
  const res = await post({ action: "invite", fromEmail: "legacy@example.com", toEmail: "x@example.com" }, "legacy@example.com");
  assert.strictEqual(res.statusCode, 401);
});
