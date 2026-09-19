// ═══════ PARSE HOUSEHOLD DESCRIPTION ═══════
// Direct response to: "let preferences reach past the rule book, a
// descriptive vision is worth more than fifty toggles" (Julie Zhuo,
// "I Never Want to Use Third-Party Software Again"). Someone describes
// their household in their own words; this turns that into the
// structured diet/cuisine values the rest of the app already runs on.
//
// SAFETY NOTE, given diet is the single most safety-critical field in
// the whole app (protected by 18 dedicated tests): this function's
// output is NEVER applied blindly. The client pre-checks the existing
// visible checkboxes/chips with what this returns, but the person still
// sees and can correct them before finishing signup. This function only
// has to be *helpful*, not perfectly correct -- the visible confirmation
// step is the actual safety net, same principle as everywhere else diet
// is handled in this app.
const VALID_DIETS = ["veg", "egg", "nonveg", "vegan", "jain"];
const VALID_CUISINES = ["kerala", "tamil", "karnataka", "andhra", "north-indian",
  "maharashtrian", "gujarati", "bengali", "continental", "goan", "northeast", "coorgi", "mangalorean"];

// This endpoint has no origin check (unlike track.js/concierge-intake.js) and
// only ever returns a validated diet/cuisine array -- no user data goes out,
// nothing gets written anywhere from this call. So CORS is opened wide
// (Access-Control-Allow-Origin: *) rather than restricted to the app's own
// domains: restricting it would have blocked the exact kind of legitimate
// testing tool that surfaced this gap, for no real security benefit, since
// there's nothing sensitive in what this returns.
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

exports.handler = async (event) => {
  // Browsers send an OPTIONS preflight before any POST with a JSON body,
  // cross-origin -- without this branch, the preflight itself gets a 405
  // (falls through to the method check below) and the real POST never
  // even gets sent, regardless of what headers that POST's response has.
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  }
  if (event.httpMethod !== "POST") return { statusCode: 405, headers: CORS_HEADERS, body: "Method not allowed" };

  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) {
    return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ error: "ANTHROPIC_API_KEY not configured" }) };
  }

  let body;
  try { body = JSON.parse(event.body); }
  catch (e) { return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: "Invalid JSON" }) }; }

  const description = (body.description || "").trim();
  if (!description) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: "No description provided" }) };
  }

  const prompt = `Someone described their household for a meal-planning app. Extract their diet(s) and regional cuisine preference(s).

Their description: "${description}"

Valid diet values (pick ALL that apply across the household -- e.g. if one person eats egg and another is fully vegetarian, include both): ${VALID_DIETS.join(", ")}
- "veg": no meat, fish, or eggs
- "egg": no meat or fish, eggs are fine
- "nonveg": eats meat/fish/eggs
- "vegan": no animal products at all
- "jain": no root vegetables, no meat, no egg

Valid cuisine values (pick 1-3 that best match, based on region or stated preference): ${VALID_CUISINES.join(", ")}

If the description doesn't give enough information to confidently pick a value, leave that array empty rather than guessing.

Respond with ONLY a JSON object, no other text, no markdown fences:
{"diet": ["value1", "value2"], "cuisine": ["value1", "value2"]}`;

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-5",
        max_tokens: 300,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      return { statusCode: 502, headers: CORS_HEADERS, body: JSON.stringify({ error: "api_call_failed", detail: err.slice(0, 500) }) };
    }

    const data = await response.json();
    const textBlock = (data.content || []).find(b => b.type === "text");
    const text = textBlock ? textBlock.text : "";

    let parsed;
    try {
      parsed = JSON.parse(text.trim());
    } catch (e) {
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        try { parsed = JSON.parse(match[0]); } catch (e2) { parsed = null; }
      }
    }

    if (!parsed) {
      return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ diet: [], cuisine: [], error: "could_not_parse" }) };
    }

    // Validate against known values -- never trust the model's output
    // directly, same discipline as every other AI-facing function today.
    const diet = Array.isArray(parsed.diet) ? parsed.diet.filter(d => VALID_DIETS.includes(d)) : [];
    const cuisine = Array.isArray(parsed.cuisine) ? parsed.cuisine.filter(c => VALID_CUISINES.includes(c)) : [];

    return {
      statusCode: 200,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ diet, cuisine }),
    };
  } catch (err) {
    return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ error: "server_exception", detail: err.message }) };
  }
};
