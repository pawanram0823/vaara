// ═══════ RECIPE LOOKUP ═══════
// Lets someone type ANY dish name and get a real recipe back -- ingredients
// and steps -- unlike the existing "what's this?" tooltip, which only shows
// a one-line description for dishes already in the app's own dictionary and
// only for dishes already sitting in a plan. This works for anything,
// typed fresh, diet-aware.
exports.handler = async (event) => {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

  if (!ANTHROPIC_API_KEY) {
    return { statusCode: 500, body: JSON.stringify({ error: "API key not configured on server" }) };
  }

  const { dishName, diet } = JSON.parse(event.body || "{}");
  if (!dishName || !dishName.trim()) {
    return { statusCode: 400, body: JSON.stringify({ error: "No dish name provided" }) };
  }
  const safeDiet = diet || "eggetarian";

  // Real bug found 2026-09-29 (live audit): this fetch had no timeout, so
  // a slow model response just hung until Netlify's own platform-level
  // function timeout eventually killed it (reported: 35-40s before the
  // browser saw anything, with a generic error that gave no hint it was a
  // timeout). 18s here is well under Netlify's ceiling, so this returns a
  // clear, specific "timeout" error on its own terms instead of letting
  // the platform kill it silently.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 18000);

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-5",
        max_tokens: 800,
        messages: [{
          role: "user",
          content: `Give a real, practical home-cook recipe for: "${dishName}".
Diet context: ${safeDiet} (only mention this if it's genuinely relevant to substitutions).
Keep it realistic for an Indian home kitchen -- proper ingredient quantities, clear steps.
If the input names more than one dish (e.g. "X and Y"), just pick the first/primary one rather than trying to cover both -- never refuse or ask which one they meant.
If the dish name is ambiguous or ridiculous/not a real dish, say so honestly rather than inventing something.
If the input is a bare generic category word rather than a specific dish (e.g. "Poriyal", "Sambar", "Dal", "Sabzi", "Palya", "Vepudu", "Thoran", "Kootu" with no vegetable or main ingredient named) -- these are TYPES of dish, not dishes themselves -- pick one common, real, specific variety of that category (e.g. "Poriyal" -> "Beans Poriyal") and give the recipe for that, rather than inventing a generic recipe or asking which vegetable they meant. Always return the specific name you picked, never the bare category word, in "dish" below.
Respond with ONLY a JSON object, no other text before or after it, no markdown code fences:
{"dish": "corrected/clean, specific dish name", "serves": "number", "time": "total time in minutes", "ingredients": ["item 1", "item 2"], "steps": ["step one", "step two"]}
If this isn't a real, makeable dish, instead respond with:
{"error": "one sentence explaining why"}`
        }]
      })
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const err = await response.text();
      return { statusCode: 502, body: JSON.stringify({ error: "api_call_failed", detail: err }) };
    }

    const data = await response.json();
    // Same fix as surprise.js/vision.js -- was blindly trusting content[0],
    // which silently returns empty text if the model ever returns a
    // non-text block first. This is the likely root cause behind every
    // single AI feature failing identically today regardless of prompt or
    // output format.
    const text = (data.content || []).find(b => b.type === "text")?.text || "";

    // JSON parsing, not regex field-matching -- same fragility already
    // found and fixed in surprise.js: strict DISH:/SERVES:/INGREDIENTS:/
    // STEPS: text parsing broke on an unusual combined dish name
    // ("egg burji and baigan bartha") that the model handled in a way
    // that didn't exactly match the expected format.
    let parsed;
    try {
      const clean = text.replace(/```json|```/g, "").trim();
      parsed = JSON.parse(clean);
    } catch (e) {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) { try { parsed = JSON.parse(jsonMatch[0]); } catch (e2) {} }
      if (!parsed) {
        return { statusCode: 200, body: JSON.stringify({ error: "parse_failed", raw: text, dishNameGiven: dishName }) };
      }
    }

    if (parsed.error) {
      return { statusCode: 200, body: JSON.stringify({ error: "not_a_real_dish", detail: parsed.error }) };
    }

    if (!parsed.dish || !String(parsed.dish).trim()) {
      return { statusCode: 200, body: JSON.stringify({ error: "parse_failed", raw: text, dishNameGiven: dishName }) };
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dish: String(parsed.dish).trim(),
        serves: parsed.serves ? String(parsed.serves).trim() : "",
        time: parsed.time ? String(parsed.time).trim() : "",
        ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients.map(s => String(s).trim()).filter(Boolean) : [],
        steps: Array.isArray(parsed.steps) ? parsed.steps.map(s => String(s).trim()).filter(Boolean) : [],
      })
    };

  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === "AbortError") {
      return { statusCode: 200, body: JSON.stringify({ error: "timeout" }) };
    }
    return { statusCode: 500, body: JSON.stringify({ error: "server_exception", detail: err.message }) };
  }
};
