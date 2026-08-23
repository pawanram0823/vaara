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
        max_tokens: 800,
        messages: [{
          role: "user",
          content: `Give a real, practical home-cook recipe for: "${dishName}".
Diet context: ${safeDiet} (only mention this if it's genuinely relevant to substitutions).
Keep it realistic for an Indian home kitchen -- proper ingredient quantities, clear steps.
If the dish name is ambiguous or ridiculous/not a real dish, say so honestly rather than inventing something.
Respond in exactly this format:
DISH: [corrected/clean dish name]
SERVES: [number]
TIME: [total time in minutes]
INGREDIENTS:
- item 1
- item 2
STEPS:
1. step one
2. step two
If this isn't a real, makeable dish, instead respond with:
ERROR: [one sentence explaining why]`
        }]
      })
    });

    if (!response.ok) {
      const err = await response.text();
      return { statusCode: 502, body: JSON.stringify({ error: "api_call_failed", detail: err }) };
    }

    const data = await response.json();
    const text = data.content?.[0]?.text || "";

    if (text.trim().startsWith("ERROR:")) {
      return { statusCode: 200, body: JSON.stringify({ error: "not_a_real_dish", detail: text.replace("ERROR:", "").trim() }) };
    }

    const dishMatch = text.match(/DISH:\s*(.+)/);
    const servesMatch = text.match(/SERVES:\s*(.+)/);
    const timeMatch = text.match(/TIME:\s*(.+)/);
    const ingredientsBlock = text.match(/INGREDIENTS:\s*([\s\S]*?)STEPS:/);
    const stepsBlock = text.match(/STEPS:\s*([\s\S]*)/);

    if (!dishMatch || !ingredientsBlock || !stepsBlock) {
      return { statusCode: 200, body: JSON.stringify({ error: "parse_failed", raw: text }) };
    }

    const ingredients = ingredientsBlock[1].split("\n").map(l => l.replace(/^-\s*/, "").trim()).filter(Boolean);
    const steps = stepsBlock[1].split("\n").map(l => l.replace(/^\d+\.\s*/, "").trim()).filter(Boolean);

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dish: dishMatch[1].trim(),
        serves: servesMatch?.[1]?.trim() || "",
        time: timeMatch?.[1]?.trim() || "",
        ingredients,
        steps,
      })
    };

  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: "server_exception", detail: err.message }) };
  }
};
