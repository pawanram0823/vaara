// ═══════ HOUSEHOLD LINKING — the network-effect layer ═══════
// Direct response to the article's specific example: an assistant that
// sits on your account AND your spouse's/friend's, and can coordinate
// "without asking questions because it already knows everyone's
// preferences." Today, Share the Duties only has a name typed in --
// Vaara knows nothing real about that person even if they also use the
// app. This is the mechanism that closes that gap.
//
// DELIBERATELY NARROW SCOPE for this first version, given the real
// privacy stakes of cross-account data visibility:
// - Only DIET is exposed to a linked person, nothing else (not their
//   full profile, not their plan, not their history). Diet is the one
//   field where getting it right actually prevents real harm (someone
//   assigning a Jain relative a root-vegetable dish by mistake).
// - Linking requires BOTH sides to act: one invites, the other must
//   explicitly accept. No one's data becomes visible to anyone without
//   their own action confirming the link.
// - The one authorization check that matters most in this whole file is
//   getDiet(): it must refuse unless a genuine, accepted link exists
//   between the two emails. That's covered by dedicated tests, not just
//   trusted to be correct by inspection.
const { getStore } = require("@netlify/blobs");
const crypto = require("crypto");

const allowedOrigins = require("./_allowed-origins");
const { normalizeEmail, proveEmail, headerKey } = require("./_auth");

// Every action acts AS one email (the inviter, the accepter, the one listing, the one asking). That email has to be
// proved, or one person can play both sides of an invite and read another family's diet.
const NEEDS_SIGN_IN = { statusCode: 401, body: JSON.stringify({ error: "Sign in with Google to use household linking" }) };

function linkKey(emailA, emailB) {
  // Order-independent key so A-invites-B and B-invites-A land on the same
  // record rather than creating two separate, inconsistent ones.
  const [a, b] = [emailA, emailB].sort();
  return `link-${a}--${b}`;
}

exports.handler = async function (event, context) {
  const origin = event.headers.origin || event.headers.referer || "";
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o));
  if (!isAllowed) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }

  const linksStore = getStore({
    name: "vaara-household-links",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });
  const profileStore = getStore({
    name: "vaara-profiles",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });

  if (event.httpMethod === "POST") {
    let body;
    try { body = JSON.parse(event.body); }
    catch (e) { return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) }; }

    const action = body.action;

    if (action === "invite") {
      const fromEmail = normalizeEmail(body.fromEmail);
      const toEmail = normalizeEmail(body.toEmail);
      if (!fromEmail || !toEmail || !fromEmail.includes("@") || !toEmail.includes("@")) {
        return { statusCode: 400, body: JSON.stringify({ error: "Both a valid fromEmail and toEmail are required" }) };
      }
      if (fromEmail === toEmail) {
        return { statusCode: 400, body: JSON.stringify({ error: "Can't link an account to itself" }) };
      }
      if (!(await proveEmail(fromEmail, { idToken: body.idToken, key: headerKey(event) })).ok) return NEEDS_SIGN_IN;
      const token = crypto.randomBytes(16).toString("hex");
      const key = linkKey(fromEmail, toEmail);
      await linksStore.setJSON(key, {
        fromEmail, toEmail, token,
        status: "pending",
        createdAt: new Date().toISOString(),
      });
      return { statusCode: 200, body: JSON.stringify({ ok: true, token }) };
    }

    if (action === "accept") {
      const token = (body.token || "").toString().trim();
      const acceptingEmail = normalizeEmail(body.acceptingEmail);
      if (!token || !acceptingEmail) {
        return { statusCode: 400, body: JSON.stringify({ error: "token and acceptingEmail are required" }) };
      }
      if (!(await proveEmail(acceptingEmail, { idToken: body.idToken, key: headerKey(event) })).ok) return NEEDS_SIGN_IN;
      // Have to find which link record this token belongs to -- tokens
      // aren't used as the storage key itself (linkKey is), so scan the
      // small set of pending links for this specific accepting email.
      // Fine at this scale; revisit with an index if link volume ever
      // makes this a real cost.
      const { blobs } = await linksStore.list({ prefix: "link-" });
      let matchedKey = null;
      let matchedRecord = null;
      for (const blob of blobs) {
        const record = await linksStore.get(blob.key, { type: "json" });
        if (record && record.token === token && record.toEmail === acceptingEmail) {
          matchedKey = blob.key;
          matchedRecord = record;
          break;
        }
      }
      if (!matchedRecord) {
        return { statusCode: 404, body: JSON.stringify({ error: "Invite not found, already used, or not addressed to this email" }) };
      }
      matchedRecord.status = "accepted";
      matchedRecord.acceptedAt = new Date().toISOString();
      await linksStore.setJSON(matchedKey, matchedRecord);
      return { statusCode: 200, body: JSON.stringify({ ok: true, linkedWith: matchedRecord.fromEmail }) };
    }

    return { statusCode: 400, body: JSON.stringify({ error: "Unknown action" }) };
  }

  if (event.httpMethod === "GET") {
    const params = event.queryStringParameters || {};
    const action = params.action;

    if (action === "list") {
      const email = normalizeEmail(params.email);
      if (!email) return { statusCode: 400, body: JSON.stringify({ error: "email required" }) };
      if (!(await proveEmail(email, { idToken: params.idToken, key: headerKey(event) })).ok) return NEEDS_SIGN_IN;
      const { blobs } = await linksStore.list({ prefix: "link-" });
      const linked = [];
      for (const blob of blobs) {
        const record = await linksStore.get(blob.key, { type: "json" });
        if (record && record.status === "accepted" && (record.fromEmail === email || record.toEmail === email)) {
          linked.push(record.fromEmail === email ? record.toEmail : record.fromEmail);
        }
      }
      return { statusCode: 200, body: JSON.stringify({ linked }) };
    }

    if (action === "info") {
      // The one authorization-critical path in this file. Refuses unless
      // an ACCEPTED link genuinely exists between these two specific
      // emails -- see tests/householdLink.test.js for the case this
      // protects against directly (an unlinked email must never get this).
      // Returns name + diet only -- still deliberately narrow, not the
      // full profile (see file header). Name is needed alongside diet so
      // a linked person shows as "Amma (Jain)" rather than a bare email.
      const forEmail = normalizeEmail(params.forEmail);
      const requestingEmail = normalizeEmail(params.requestingEmail);
      if (!forEmail || !requestingEmail) {
        return { statusCode: 400, body: JSON.stringify({ error: "forEmail and requestingEmail are required" }) };
      }
      if (!(await proveEmail(requestingEmail, { idToken: params.idToken, key: headerKey(event) })).ok) return NEEDS_SIGN_IN;
      const record = await linksStore.get(linkKey(forEmail, requestingEmail), { type: "json" });
      if (!record || record.status !== "accepted") {
        return { statusCode: 403, body: JSON.stringify({ error: "No accepted link exists between these accounts" }) };
      }
      const profileRecord = await profileStore.get(`profile-${forEmail}`, { type: "json" });
      const diet = (profileRecord && profileRecord.profile && profileRecord.profile.diet) || null;
      const name = (profileRecord && profileRecord.profile && profileRecord.profile.name) || null;
      return { statusCode: 200, body: JSON.stringify({ name, diet }) };
    }

    return { statusCode: 400, body: JSON.stringify({ error: "Unknown action" }) };
  }

  return { statusCode: 405, body: "Method Not Allowed" };
};
