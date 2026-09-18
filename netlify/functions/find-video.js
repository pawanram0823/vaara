// Finds a REAL, SPECIFIC video for a dish -- not a search-results page like
// getVideoUrl()'s fallback in index.html. Two-step YouTube Data API v3 call:
// search.list to find candidates (already relevance-ranked for the query),
// then videos.list to get real view counts (search.list alone doesn't
// return them), used only as a quality floor to exclude near-zero-view
// junk -- NOT as the primary ranking signal. See MIN_VIEW_COUNT and the
// selection logic below for why: an earlier version picked the highest
// view count among all trusted channels, which sounds reasonable but is
// actually broken -- Hebbar's Kitchen dwarfs every smaller regional
// specialist channel (Bong Eats, Vahchef, etc.) in raw view count almost
// regardless of the dish, so "highest view count" silently collapsed into
// "whichever channel is most famous, every time" and defeated the entire
// point of having several regional specialists in the trusted list. The
// fix: respect search.list's own relevance ranking for THIS query (it
// already accounts for title/description match to the dish), and only use
// view count to filter out genuine junk, not to override relevance.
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
// CACHE KEY IS VERSIONED (see CACHE_VERSION below): every dish already
// looked up under the old, broken ranking is stuck with that bad pick
// forever under its old key, since results are cached permanently. Rather
// than trying to hunt down and delete every poisoned entry, bumping the
// version prefix makes every dish look itself up fresh under the new
// algorithm -- the old entries just sit there unused and harmless.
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

// Bump this whenever the selection algorithm changes meaningfully enough
// that previously-cached picks should be re-evaluated rather than trusted.
// v1 used "highest view count among trusted channels" -- the Hebbar's
// Kitchen bug. v2 uses search relevance order with a view-count floor.
const CACHE_VERSION = "v2";

// Below this, a video is treated as too obscure/low-signal to trust even
// from an allowlisted channel -- guards against a channel's one genuinely
// bad or mistagged upload, without letting view count drive the ranking.
const MIN_VIEW_COUNT = 1000;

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
  // Storage key is versioned; the plain `key` above is still what gets used
  // to build the actual YouTube search query text further down.
  const storageKey = `${CACHE_VERSION}:${key}`;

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
      const cached = await store.get(storageKey, { type: "json" });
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
      if (store) await store.setJSON(storageKey, negative);
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(negative) };
    }

    // videos.list: 1 quota unit total for this call (not per video) -- this
    // is what actually gets us real view counts, since search.list doesn't
    // include statistics at all.
    const statsRes = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${ids.join(",")}&key=${apiKey}`
    );
    const statsData = await statsRes.json();
    const byId = {};
    for (const v of (statsData.items || [])) {
      byId[v.id] = {
        videoId: v.id,
        title: v.snippet && v.snippet.title,
        channelTitle: v.snippet && v.snippet.channelTitle,
        viewCount: parseInt((v.statistics && v.statistics.viewCount) || "0", 10),
      };
    }
    // videos.list doesn't guarantee it echoes results back in the order the
    // ids were requested in, so re-order explicitly against `ids`, which is
    // search.list's own relevance ranking for this exact query -- that
    // ranking is the signal we actually want to keep, not discard.
    const candidates = ids.map(id => byId[id]).filter(Boolean);

    // Pick the FIRST relevance-ranked result that's both from a trusted
    // channel and clears a basic view-count sanity floor. This is the
    // actual fix for the "everything becomes Hebbar's Kitchen" bug: the
    // previous version sorted all trusted matches by view count and always
    // took the max, which just picks whichever channel is biggest overall,
    // not whichever video best fits this specific dish. Respecting
    // search's own relevance order (built from title/description match to
    // the query) instead lets a smaller regional-specialist channel win
    // when it's genuinely the better match for that dish.
    const winner = candidates.find(c =>
      c.channelTitle &&
      TRUSTED_CHANNELS.some(t => c.channelTitle.toLowerCase().includes(t)) &&
      c.viewCount >= MIN_VIEW_COUNT
    );

    if (!winner) {
      // No trusted-channel match -- don't gamble on an unvetted channel,
      // let the frontend fall back to today's search-link behavior instead.
      const negative = { found: false, checkedAt: new Date().toISOString() };
      if (store) await store.setJSON(storageKey, negative);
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
    if (store) await store.setJSON(storageKey, result);
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(result) };
  } catch (e) {
    console.log("find-video error:", e.message);
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ found: false, reason: "lookup_failed" }) };
  }
};
