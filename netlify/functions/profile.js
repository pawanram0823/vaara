// Server-side profile store, keyed by email. Solves cross-device restore:
// a user on a NEW browser/device can type their email and get their whole
// profile back, instead of retyping everything (localStorage alone can't
// survive a new device, or Safari's automatic storage-clearing after
// inactivity — see ADMIN NOTE at bottom).
const { getStore } = require("@netlify/blobs");

const allowedOrigins = require("./_allowed-origins");

// Identity: see _auth.js. A profile is "claimed" the first time its owner proves it with Google; from then on
// reading or changing it needs the Google token or the owner key (x-vaara-key header). Profiles nobody has
// claimed yet keep the old email-only behaviour, so no existing user is locked out.
const { normalizeEmail, safeEqual, newKey, verifyGoogleIdToken, headerKey } = require("./_auth");

exports.handler = async function (event, context) {
  const origin = event.headers.origin || event.headers.referer || "";
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o));
  if (!isAllowed) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }

  const store = getStore({
    name: "vaara-profiles",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });

  if (event.httpMethod === "POST") {
    // Save/update a profile, keyed by email
    let body;
    try { body = JSON.parse(event.body); }
    catch (e) { return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) }; }

    const email = normalizeEmail(body.email);
    if (!email || !email.includes("@")) {
      return { statusCode: 400, body: JSON.stringify({ error: "Valid email required" }) };
    }
    try {
      const existing = await store.get(`profile-${email}`, { type: "json" });
      let ownerKey = (existing && existing.ownerKey) || null;
      // Proof of ownership: a fresh Google token, or the owner key this device was given at sign-in.
      // A Google token that fails to verify (expired after an hour, say) simply counts as no proof.
      const verified = body.idToken ? await verifyGoogleIdToken(body.idToken) : null;
      const byToken = !!verified && verified === email;
      const sentKey = headerKey(event);
      const byKey = !!ownerKey && !!sentKey && safeEqual(ownerKey, sentKey);
      if (ownerKey && !byToken && !byKey) {
        return { statusCode: 401, body: JSON.stringify({ error: "This account is protected. Sign in with Google to save changes." }) };
      }
      if (!ownerKey && byToken) ownerKey = newKey(); // first proof: claim the profile
      const record = { email, profile: body.profile, savedAt: new Date().toISOString() };
      if (ownerKey) record.ownerKey = ownerKey;
      await store.setJSON(`profile-${email}`, record);
      const out = { ok: true };
      if (ownerKey && (byToken || byKey)) out.ownerKey = ownerKey;
      return { statusCode: 200, body: JSON.stringify(out) };
    } catch (e) {
      return { statusCode: 500, body: JSON.stringify({ error: "Storage failed" }) };
    }
  }

  if (event.httpMethod === "GET") {
    // Restore a profile by email
    const params = event.queryStringParameters || {};
    const email = normalizeEmail(params.email);
    if (!email) {
      return { statusCode: 400, body: JSON.stringify({ error: "Email required" }) };
    }
    // A caller that sends an idToken is asserting the real Google sign-in flow: verify it, and fail closed.
    let proof = null; // "google" | "link" | "key" | null
    if (params.idToken) {
      const verifiedEmail = await verifyGoogleIdToken(params.idToken);
      if (!verifiedEmail || verifiedEmail !== email) {
        return { statusCode: 401, body: JSON.stringify({ error: "Token verification failed" }) };
      }
      proof = "google";
    }
    try {
      const record = await store.get(`profile-${email}`, { type: "json" });
      if (!record) {
        return { statusCode: 404, body: JSON.stringify({ error: "No profile found for this email" }) };
      }
      // A restore link (see restore-token.js) was issued to this email's owner, so it counts as proof too.
      if (!proof && params.rt) {
        const rtStore = getStore({ name: "vaara-restore-tokens", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
        const rt = await rtStore.get(`rt-${String(params.rt).trim()}`, { type: "json" });
        if (rt && rt.email === email && new Date(rt.expiresAt) > new Date()) proof = "link";
      }
      const sentKey = headerKey(event);
      if (!proof && record.ownerKey && sentKey && safeEqual(record.ownerKey, sentKey)) proof = "key";
      // A claimed profile never opens on an email alone. An unclaimed one still does (people from before Google sign-in).
      if (record.ownerKey && !proof) {
        return { statusCode: 403, body: JSON.stringify({ error: "This account is protected. Sign in with Google to restore it." }) };
      }
      let ownerKey = record.ownerKey || null;
      if (proof === "google" && !ownerKey) { // first Google proof: claim it
        ownerKey = newKey();
        await store.setJSON(`profile-${email}`, Object.assign({}, record, { ownerKey }));
      }
      // Separate store, separate key namespace from the profile itself, so an admin-granted subscription
      // (see admin.js) never gets clobbered by a normal client profile save, and vice versa.
      const subStore = getStore({
        name: "vaara-subscriptions",
        siteID: process.env.NETLIFY_SITE_ID,
        token: process.env.NETLIFY_TOKEN,
      });
      const subscription = await subStore.get(`sub-${email}`, { type: "json" });
      const out = { profile: record.profile, subscription: subscription || null };
      if (proof && ownerKey) out.ownerKey = ownerKey;
      return { statusCode: 200, body: JSON.stringify(out) };
    } catch (e) {
      return { statusCode: 500, body: JSON.stringify({ error: "Storage failed" }) };
    }
  }

  return { statusCode: 405, body: "Method Not Allowed" };
};
