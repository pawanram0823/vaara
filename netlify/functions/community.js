// Community dish exchange — households in the same city share what they
// cooked, other households in that city can see it. This is the feature
// behind the "your mum wanted company while cooking" conversation: cooking
// alone is the actual pain point, not the recipes themselves. This doesn't
// try to fix loneliness directly — it gives people a low-effort way to see
// that someone else, nearby, made something today too.
//
// Deliberately minimal for v1, on purpose:
//   - No photos. Text only. Keeps moderation surface near zero.
//   - No phone numbers, no exact addresses. Just a city and a first name/
//     nickname the poster chooses themselves.
//   - No accounts/auth beyond what Vaara already has — reuses profile.city.
// If this gets real usage, THEN it earns photos, replies, likes etc. Not
// before — matches the "bootstrappable, don't over-build" instinct.
//
// GET  /.netlify/functions/community?city=bangalore   -> recent posts for that city
// POST /.netlify/functions/community  { city, dishName, note, authorName }
const { getStore } = require("@netlify/blobs");

const MAX_POSTS_RETURNED = 30;
const MAX_NOTE_LEN = 240;
const MAX_NAME_LEN = 40;

function slugCity(c) {
  return String(c || "unknown").toLowerCase().trim().replace(/[^a-z0-9-]/g, "-").slice(0, 40) || "unknown";
}

exports.handler = async function (event, context) {
  const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
  try {
    const store = getStore({
      name: "vaara-community",
      siteID: process.env.NETLIFY_SITE_ID,
      token: process.env.NETLIFY_TOKEN,
    });

    if (event.httpMethod === "GET") {
      const city = slugCity((event.queryStringParameters || {}).city);
      const { blobs } = await store.list({ prefix: `post:${city}:` });
      // Blob keys embed a timestamp so lexical sort == chronological sort.
      const sorted = blobs.sort((a, b) => (a.key < b.key ? 1 : -1)).slice(0, MAX_POSTS_RETURNED);
      const posts = [];
      for (const b of sorted) {
        const p = await store.get(b.key, { type: "json" });
        if (p) posts.push(p);
      }
      return { statusCode: 200, headers, body: JSON.stringify({ posts }) };
    }

    if (event.httpMethod === "POST") {
      const body = JSON.parse(event.body || "{}");
      const city = slugCity(body.city);
      const dishName = String(body.dishName || "").trim().slice(0, 80);
      const note = String(body.note || "").trim().slice(0, MAX_NOTE_LEN);
      const authorName = String(body.authorName || "A neighbour").trim().slice(0, MAX_NAME_LEN);
      if (!dishName) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: "dishName required" }) };
      }
      const now = Date.now();
      const id = `${now}-${Math.random().toString(36).slice(2, 8)}`;
      const key = `post:${city}:${id}`;
      const post = { id, city, dishName, note, authorName, createdAt: now };
      await store.setJSON(key, post);
      return { statusCode: 200, headers, body: JSON.stringify({ post }) };
    }

    return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
  } catch (e) {
    return { statusCode: 200, headers, body: JSON.stringify({ posts: [], error: "temporarily unavailable" }) };
  }
};
