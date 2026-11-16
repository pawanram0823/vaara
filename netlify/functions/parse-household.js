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

  if (await require("./_rate-limit").overLimit(event, "parsehousehold", 20, 10 * 60 * 1000)) return { statusCode: 429, headers: CORS_HEADERS, body: JSON.stringify({ error: "Too many requests. Please wait a few minutes and try again." }) };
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

Valid diet values: ${VALID_DIETS.join(", ")}
- "veg": no meat, fish, or eggs (but dairy is fine)
- "egg": no meat or fish, eggs are fine
- "nonveg": eats meat/fish/eggs
- "vegan": no animal products at all, including dairy
- "jain": no root vegetables, no meat, no egg

CRITICAL: each person in the household maps to exactly ONE of these values -- never tag one person's diet with more than one value, even though vegan and jain diets technically also satisfy the "veg" definition. A person who said they're vegan is "vegan" only, NEVER also "veg". A person who said they're jain is "jain" only, NEVER also "veg". Someone who just said "vegetarian" with nothing more specific is "veg" only.

Only include MULTIPLE values in the returned array when the household genuinely contains different people with different diets -- e.g. "I'm vegetarian, my husband eats meat" is a real two-person household and should return ["veg","nonveg"]. A single person describing their own single diet, however it's phrased, always returns exactly one value.

If the description doesn't give enough information to confidently pick a value, leave that array empty rather than guessing.

Valid cuisine values (pick 1-3 that best match, based on region or stated preference): ${VALID_CUISINES.join(", ")}

Also extract any foods, ingredients or allergens the household wants to avoid or never eat -- phrases like "avoid X", "no X", "allergic to X", "can't have X", "X allergy", "never eat X". Return each as a short plain food name (e.g. "peanuts", "paneer", "shellfish"), lowercase, no extra words. If nothing is mentioned, return an empty array. This field is safety-relevant (allergies), so only include a term the description actually states -- never infer one from the diet or cuisine alone.

Respond with ONLY a JSON object, no other text, no markdown fences:
{"diet": ["value1", "value2"], "cuisine": ["value1", "value2"], "avoid": ["term1", "term2"]}`;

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
      return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ diet: [], cuisine: [], avoid: [], error: "could_not_parse" }) };
    }

    // Validate against known values -- never trust the model's output
    // directly, same discipline as every other AI-facing function today.
    let diet = Array.isArray(parsed.diet) ? parsed.diet.filter(d => VALID_DIETS.includes(d)) : [];
    const cuisine = Array.isArray(parsed.cuisine) ? parsed.cuisine.filter(c => VALID_CUISINES.includes(c)) : [];
    // Free-text terms, not a fixed enum, so only basic sanitizing (string,
    // trimmed, non-empty, capped length, deduped) rather than a whitelist --
    // same reasoning as the manually-typed "Never eat" field this feeds into.
    const avoid = Array.isArray(parsed.avoid)
      ? [...new Set(parsed.avoid.filter(a => typeof a === "string" && a.trim()).map(a => a.trim().toLowerCase().slice(0, 40)))]
      : [];

    // HARD SAFETY NET, not just a prompt instruction: vegan and jain diets
    // both technically also satisfy "veg"'s definition (no meat/fish/eggs),
    // so a model can reasonably double-tag someone who said "I'm vegan" as
    // both "veg" and "vegan" even when told not to -- prompts reduce this,
    // they don't guarantee it, and this one can't be allowed to fail
    // silently. Downstream, getEffectiveDiet() resolves multiple ticked
    // diets by picking the most PERMISSIVE one (the right behavior for a
    // real mixed household, e.g. vegetarian + meat-eater). But if "veg" is
    // wrongly sitting alongside "vegan" or "jain" for what was actually one
    // person's single strict diet, that same resolution logic would pick
    // "veg" over the stricter one -- silently serving a vegan person dairy,
    // or a jain person onion/garlic. So: whenever vegan or jain is present,
    // "veg" is dropped from the array. This never removes a legitimate
    // mixed-household signal, since a household that's genuinely part
    // vegetarian and part vegan/jain still correctly ends up on the
    // stricter, safer diet here -- exactly what "no deviation whatsoever"
    // requires for a stated vegan/jain/vegetarian preference.
    if (diet.includes("vegan") || diet.includes("jain")) {
      diet = diet.filter(d => d !== "veg");
    }

    return {
      statusCode: 200,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ diet, cuisine, avoid }),
    };
  } catch (err) {
    return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ error: "server_exception", detail: err.message }) };
  }
};
