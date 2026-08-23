// PUBLIC endpoint — no ADMIN_KEY needed, unlike admin.js and stats.js.
// This is intentional: it returns nothing sensitive, just a single number,
// so the app itself can safely call it to show a "X people planning with
// Vaara" counter to visitors. Never add emails, names, or anything personal
// to this response — that's what the key-protected admin.js is for.
//
// Usage from the app: fetch("/.netlify/functions/public-stats")
// Returns: { plansCreated: <number> }
const { getStore } = require("@netlify/blobs");

exports.handler = async function (event, context) {
  try {
    const store = getStore({
      name: "vaara-events",
      siteID: process.env.NETLIFY_SITE_ID,
      token: process.env.NETLIFY_TOKEN,
    });
    const counters = (await store.get("counters", { type: "json" })) || {};
    // "signup" fires once per completed onboarding — which is also the
    // moment a first meal plan gets generated (finish() → generatePlan()).
    // So this number IS "how many people have made a meal plan with Vaara."
    const plansCreated = counters["signup"] || 0;
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
      body: JSON.stringify({ plansCreated }),
    };
  } catch (e) {
    // Fail quietly with 0 rather than breaking anything — this is a nice-to-have
    // display, never something that should block or error out the app.
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plansCreated: 0 }) };
  }
};
