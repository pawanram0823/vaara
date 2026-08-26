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
If the request is ambiguous or oddly worded, make your best guess at what they meant and proceed anyway — never refuse or ask a clarifying question.
Only suggest dishes appropriate for a ${safeDiet} diet.
Respond with ONLY a JSON object, no other text before or after it, no markdown code fences:
{"dish": "specific dish name", "why": "one sentence why it fits the request", "time": "cooking time in minutes"}`
    : `You are an Indian meal planning assistant. The user has: "${prompt}".
Their diet: ${safeDiet}. Their cuisine preference: ${safeCuisine}.
Suggest ONE specific Indian dish they can make with what they have.
If any listed item is unclear, misspelled, or a brand name rather than a raw ingredient, do your best guess at what they meant and proceed anyway — never refuse or ask a clarifying question. Base the suggestion on whichever ingredients you can confidently identify, even if you ignore one or two unclear ones.
This person wants to cook RIGHT NOW with what's on hand, not add something to a future plan -- so include real, actually-usable steps, not just a name.
Only suggest dishes appropriate for a ${safeDiet} diet.
Respond with ONLY a JSON object, no other text before or after it, no markdown code fences:
{"dish": "dish name", "why": "one sentence why it works with these ingredients", "time": "cooking time in minutes", "steps": ["first step", "second step", "..."]}`;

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
        max_tokens: 700,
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

    // JSON parsing, not regex field-matching -- the earlier plain-text
    // DISH:/WHY:/STEPS: format broke the moment STEPS was added: more
    // required output made partial-match failures more likely, and a
    // 300-token cap (sized for the old 3-line format) meant longer
    // responses could get cut off before a match was even possible.
    // Same JSON-parse pattern already proven reliable in vision.js.
    let parsed;
    try {
      const clean = text.replace(/```json|```/g, "").trim();
      parsed = JSON.parse(clean);
    } catch (e) {
      // Defensive fallback: if the model added any stray text around the
      // JSON despite instructions not to, try pulling out just the first
      // {...} block rather than failing outright on the whole response.
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try { parsed = JSON.parse(jsonMatch[0]); } catch (e2) { /* still no good, fall through below */ }
      }
      if (!parsed) {
        // Diagnostic fields pinpointing exactly what came back, since
        // "no_dish_found" alone doesn't distinguish an empty response from
        // a malformed one from a genuinely-declined one -- found the hard
        // way that this distinction matters and was previously invisible.
        return {
          statusCode: 200,
          body: JSON.stringify({
            error: "no_dish_found",
            raw: text,
            promptGiven: prompt,
            finishReason: data.stop_reason,
            contentBlockCount: data.content?.length ?? -1,
            contentBlockType: data.content?.[0]?.type || "none",
            textLength: text.length
          })
        };
      }
    }

    if (!parsed.dish || !String(parsed.dish).trim()) {
      return { statusCode: 200, body: JSON.stringify({ error: "no_dish_found", raw: text, promptGiven: prompt, textLength: text.length }) };
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dish: String(parsed.dish).trim(),
        why: parsed.why ? String(parsed.why).trim() : "",
        time: parsed.time ? String(parsed.time).trim() : "",
        steps: Array.isArray(parsed.steps) ? parsed.steps.map(s => String(s).trim()).filter(Boolean) : []
      })
    };

  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: "server_exception", detail: err.message }) };
  }
};
