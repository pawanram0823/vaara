// Finds a REAL, SPECIFIC video for a dish -- not a search-results page like
// getVideoUrl()'s fallback in index.html. Two-step YouTube Data API v3 call:
// search.list to find candidates, then videos.list to get real view counts
// (search.list alone doesn't return view counts), then picks the
// highest-viewed result from a trusted-creator allowlist.
//
// WHY CACHING IS NOT OPTIONAL, NOT JUST AN OPTIMIZATION: YouTube's free
// quota is 10,000 units/day, and a single search.list call costs 100 units
// -- that's a hard ceiling of 100 searches/day, total, for the whole app,
// on every account tier (Google doesn't sell more; you can only apply for
// an extension). Calling this live on every "watch video" tap would exhaust
// the day's quota after ~100 taps and silently break the feature for
// everyone else. So: search once per distinct dish, cache the winner
// permanently in Netlify Blobs, and every future request for that same
// dish costs zero quota. Negative results (no trusted video found) are
// also cached, with a cooldown, so a dish that fails once doesn't get
// re-searched (and re-burn quota) on every subsequent request for it.
//
// Requires a YOUTUBE_API_KEY environment variable (free -- Google Cloud
// Console, no billing needed) set in Netlify. If it's not set yet, this
// returns {found:false, reason:"not_configured"} immediately so the
// frontend falls back to today's existing search-link behavior rather
// than erroring -- this can ship and sit dormant until the key exists.
const { getStore } = require("@netlify/blobs");

// Channel-name allowlist, matched case-insensitively against each result's
// channelTitle. Deliberately name-based, not channel-ID-based -- a wrong or
// stale hardcoded channel ID fails silently and permanently, while a name
// match is self-evident and easy to extend later.
const TRUSTED_CHANNELS = [
  "hebbar", "ranveer brar", "sanjeev kapoor", "vahchef", "nisha madhulika",
  "village cooking channel", "cookingshooking", "bong eats", "your food lab",
  "kabitas kitchen",
];

const CUISINE_SEARCH_TERM = {
  kerala: "kerala", tamil: "tamil style", karnataka: "karnataka style",
  andhra: "andhra style", "north-indian": "north indian",
  "south-indian": "south indian", maharashtrian: "maharashtrian style",
  gujarati: "gujarati style", bengali: "bengali style", continental: "",
  default: "indian",
};

function cacheKeyFor(dishName){
  return dishName.split("+")[0].trim().toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const allowedOrigins = require("./_allowed-origins");
  const origin = event.headers.origin || event.headers.referer || "";
  if (!allowedOrigins.some(o => origin.startsWith(o))) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }

  let body;
  try { body = JSON.parse(event.body); } catch (e) {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) };
  }

  const dishName = (body.dishName || "").toString().trim().slice(0, 200);
  const cuisine = (body.cuisine || "default").toString().trim();
  if (!dishName) {
    return { statusCode: 400, body: JSON.stringify({ error: "dishName is required" }) };
  }

  const key = cacheKeyFor(dishName);
  if (!key) {
    return { statusCode: 200, body: JSON.stringify({ found: false, reason: "empty_dish" }) };
  }

  let store;
  try {
    store = getStore({
      name: "vaara-video-cache",
      siteID: process.env.NETLIFY_SITE_ID,
      token: process.env.NETLIFY_TOKEN,
    });
  } catch (e) {
    // No cache available -- proceed straight to a live lookup (or the
    // not_configured fallback below) rather than failing the whole request.
    store = null;
  }

  // Cache check -- zero quota cost, this is the path almost every real
  // request should take once the cache has filled in.
  if (store) {
    try {
      const cached = await store.get(key, { type: "json" });
      if (cached) {
        const isNegative = cached.found === false;
        const cooldownOver = Date.now() - new Date(cached.checkedAt).getTime() > 30 * 24 * 60 * 60 * 1000;
        if (!isNegative || !cooldownOver) {
          return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(cached) };
        }
        // negative result older than 30 days -- worth one more try, YouTube's
        // catalog for a dish can improve over months
      }
    } catch (e) {
      // cache read failing shouldn't block the feature -- fall through to a
      // live lookup rather than erroring
    }
  }

  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ found: false, reason: "not_configured" }) };
  }

  const term = CUISINE_SEARCH_TERM[cuisine] || CUISINE_SEARCH_TERM.default;
  const query = [term, key, "recipe"].filter(Boolean).join(" ");

  try {
    // search.list: 100 quota units. Only reached on a genuine cache miss.
    const searchRes = await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=10&q=${encodeURIComponent(query)}&key=${apiKey}`
    );
    const searchData = await searchRes.json();
    if (searchData.error) {
      console.log("YouTube search.list error:", JSON.stringify(searchData.error));
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ found: false, reason: "api_error" }) };
    }
    const ids = (searchData.items || []).map(it => it.id && it.id.videoId).filter(Boolean);
    if (!ids.length) {
      const negative = { found: false, checkedAt: new Date().toISOString() };
      if (store) await store.setJSON(key, negative);
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(negative) };
    }

    // videos.list: 1 quota unit total for this call (not per video) -- this
    // is what actually gets us real view counts, since search.list doesn't
    // include statistics at all.
    const statsRes = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${ids.join(",")}&key=${apiKey}`
    );
    const statsData = await statsRes.json();
    const candidates = (statsData.items || []).map(v => ({
      videoId: v.id,
      title: v.snippet && v.snippet.title,
      channelTitle: v.snippet && v.snippet.channelTitle,
      viewCount: parseInt((v.statistics && v.statistics.viewCount) || "0", 10),
    }));

    const trusted = candidates.filter(c =>
      c.channelTitle && TRUSTED_CHANNELS.some(t => c.channelTitle.toLowerCase().includes(t))
    );
    const winner = trusted.sort((a, b) => b.viewCount - a.viewCount)[0];

    if (!winner) {
      // No trusted-channel match -- don't gamble on an unvetted channel,
      // let the frontend fall back to today's search-link behavior instead.
      const negative = { found: false, checkedAt: new Date().toISOString() };
      if (store) await store.setJSON(key, negative);
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(negative) };
    }

    const result = {
      found: true,
      videoId: winner.videoId,
      title: winner.title,
      channelTitle: winner.channelTitle,
      viewCount: winner.viewCount,
      cachedAt: new Date().toISOString(),
    };
    if (store) await store.setJSON(key, result);
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(result) };
  } catch (e) {
    console.log("find-video error:", e.message);
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ found: false, reason: "lookup_failed" }) };
  }
};
