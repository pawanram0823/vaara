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
If the request is ambiguous or oddly worded, make your best guess at what they meant and proceed anyway — never refuse or ask a clarifying question, and never skip the required format below for any reason.
Reply in exactly this format, with no other text before or after it:
DISH: [specific dish name]
WHY: [one sentence why it fits the request]
TIME: [cooking time in minutes]
Only suggest dishes appropriate for a ${safeDiet} diet.`
    : `You are an Indian meal planning assistant. The user has: "${prompt}".
Their diet: ${safeDiet}. Their cuisine preference: ${safeCuisine}.
Suggest ONE specific Indian dish they can make with what they have.
If any listed item is unclear, misspelled, or a brand name rather than a raw ingredient, do your best guess at what they meant and proceed anyway — never refuse or ask a clarifying question, and never skip the required format below for any reason. Base the suggestion on whichever ingredients you can confidently identify, even if you ignore one or two unclear ones.
This person wants to cook RIGHT NOW with what's on hand, not add something to a future plan -- so include real, actually-usable steps, not just a name.
Reply in exactly this format, with no other text before or after it:
DISH: [dish name]
WHY: [one sentence why it works with these ingredients]
TIME: [cooking time in minutes]
STEPS:
1. [first step]
2. [second step]
3. [etc -- as many as genuinely needed, keep each step short]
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

    const dishMatch = text.match(/DISH:\s*(.+)/i);
    const whyMatch = text.match(/WHY:\s*(.+)/i);
    const timeMatch = text.match(/TIME:\s*(.+)/i);
    const stepsBlock = text.match(/STEPS:\s*([\s\S]*)/i);

    if (!dishMatch || !dishMatch[1].trim()) {
      // Log the actual raw model response, not just "it failed" — this was
      // previously invisible: a user hit this exact case (real ingredients,
      // one ambiguous item) and there was no way to see why without them
      // sending a screenshot. Now it shows up in the funnel data with the
      // real model output attached.
      return { statusCode: 200, body: JSON.stringify({ error: "no_dish_found", raw: text, promptGiven: prompt }) };
    }

    // Steps are only requested for "ingredients" mode (see promptText above)
    // -- "craving" mode is placing a dish into a formal weekly plan slot,
    // where the existing recipe-lookup feature already covers "how do I make
    // this." Missing steps here just means the model didn't follow format;
    // don't fail the whole response over it, the dish name is still useful.
    const steps = stepsBlock
      ? stepsBlock[1].split("\n").map(l => l.replace(/^\d+\.\s*/, "").trim()).filter(Boolean)
      : [];

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dish: dishMatch[1].trim(),
        why: whyMatch?.[1]?.trim() || "",
        time: timeMatch?.[1]?.trim() || "",
        steps
      })
    };

  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: "server_exception", detail: err.message }) };
  }
};
