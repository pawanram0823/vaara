exports.handler = async (event) => {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

  if (!ANTHROPIC_API_KEY) {
    return { statusCode: 500, body: JSON.stringify({ error: "API key not configured on server" }) };
  }

  const { prompt, diet, cuisine, mode } = JSON.parse(event.body || "{}");
  if (!prompt || !prompt.trim()) {
    return { statusCode: 400, body: JSON.stringify({ error: "No ingredients provided" }) };
  }

  const safeDiet = diet || "eggetarian";
  const safeCuisine = cuisine || "south indian";

  // mode "craving": user typed a free-text want (e.g. "continental", "something
  // light", "biryani") into the weekly note and is placing it into an actual
  // meal slot. This must resolve to ONE real named dish, not echo the input
  // back — that was the bug (raw text was being written straight into the
  // plan). mode default/"ingredients" keeps the original behaviour.
  const promptText = mode === "craving"
    ? `You are an Indian meal planning assistant. The user typed this into a "what do you want to eat" box and is placing it into a specific meal slot: "${prompt}".
Their diet: ${safeDiet}. Their cuisine preference: ${safeCuisine}.
This could be a cuisine/category (e.g. "continental", "something light"), a rough craving, or an actual dish name already.
Suggest ONE specific, real, named dish (never a category or cuisine word as the dish name itself) that satisfies this request.
Reply in exactly this format:
DISH: [specific dish name]
WHY: [one sentence why it fits the request]
TIME: [cooking time in minutes]
Only suggest dishes appropriate for a ${safeDiet} diet.`
    : `You are an Indian meal planning assistant. The user has: "${prompt}".
Their diet: ${safeDiet}. Their cuisine preference: ${safeCuisine}.
Suggest ONE specific Indian dish they can make with what they have.
Reply in exactly this format:
DISH: [dish name]
WHY: [one sentence why it works with these ingredients]
TIME: [cooking time in minutes]
Only suggest dishes appropriate for a ${safeDiet} diet.`;

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: "claude-sonnet-5",
        max_tokens: 300,
        messages: [{
          role: "user",
          content: promptText
        }]
      })
    });

    if (!response.ok) {
      const err = await response.text();
      return { statusCode: 502, body: JSON.stringify({ error: "api_call_failed", detail: err }) };
    }

    const data = await response.json();
    const text = data.content?.[0]?.text || "";

    const dishMatch = text.match(/DISH:\s*(.+)/);
    const whyMatch = text.match(/WHY:\s*(.+)/);
    const timeMatch = text.match(/TIME:\s*(.+)/);

    if (!dishMatch) {
      return { statusCode: 200, body: JSON.stringify({ error: "no_dish_found", raw: text }) };
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dish: dishMatch[1].trim(),
        why: whyMatch?.[1]?.trim() || "",
        time: timeMatch?.[1]?.trim() || ""
      })
    };

  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: "server_exception", detail: err.message }) };
  }
};
