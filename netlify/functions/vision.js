exports.handler = async function (event, context) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  // Only accept calls that actually came from the Vaara site itself — not a
  // foolproof defense (headers can be spoofed by a determined attacker), but it
  // stops casual/scripted abuse from anyone who finds this URL directly and
  // hammers it, which would otherwise run up the real Anthropic API bill.
  const allowedOrigins = require("./_allowed-origins");
  const origin = event.headers.origin || event.headers.referer || "";
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o));
  if (!isAllowed) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }

  if (await require("./_rate-limit").overLimit(event, "vision", 20, 10 * 60 * 1000)) return require("./_rate-limit").TOO_MANY;
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) {
    return { statusCode: 500, body: JSON.stringify({ error: "API key not configured" }) };
  }

  let body;
  try {
    body = JSON.parse(event.body);
  } catch (e) {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) };
  }

  const { imageData, mediaType, mode, diet, cuisine } = body;

  if (!imageData || !mediaType || !mode) {
    return { statusCode: 400, body: JSON.stringify({ error: "Missing imageData, mediaType or mode" }) };
  }

  const dietNote = diet ? `The user follows a ${diet} diet.` : "";
  const cuisineNote = cuisine ? `Their cuisine preference is ${cuisine}.` : "";

  const prompts = {
    dishes: `You are a helpful Indian meal planner. Look at this photo carefully.
It may be a handwritten meal plan, a recipe book, a menu, or a list of dishes.
Real handwritten meal plans are often messy in specific ways — expect and work
through all of these:
- Hand-drawn table grids with uneven or wavy lines, not a clean printed table
- Cursive or fast, informal handwriting, sometimes hard to read at a glance
- Words crossed out and corrected, or arrows redirecting an item to a different
  day/meal than where it was originally written — follow the arrow, use the
  corrected placement, not the crossed-out one
- Multiple dishes crammed into one cell, separated by "+" or commas
- Unrelated notes in the margins (shopping lists, appointments, errands) —
  ignore these entirely, they are not dishes
- Dates or day names (e.g. "16th Sat", "17th Sun") as row headers instead of
  just meal names — use these to organize by day if present, but the goal is
  still the breakfast/lunch/dinner extraction below regardless of date format
Handwriting may be messy, informal, or not clearly organized by meal — do your best
to identify dish names even if labels are abbreviated, in shorthand, or just listed
without headers. If a dish's meal type isn't explicit, use your best judgement based
on what the dish typically is (e.g. poha/upma → breakfast, dal/sabzi/rice → lunch or dinner).

IMPORTANT — do not treat this as pass/fail. Real handwriting is often too messy or
ambiguous to confidently sort every single item into breakfast/lunch/dinner, and
giving up entirely on an item you can partially read is worse than a best guess the
person can fix in two seconds. So: every dish name you can make out AT ALL goes into
the output — if you're confident which meal it belongs to, put it in that array; if
you can read the dish but genuinely cannot tell which meal it's for, put it in
"uncertain" instead of dropping it. Never silently discard a legible dish name just
because its meal-type or day isn't clear.

Extract everything you can. Format your response as JSON:
{
  "breakfast": ["dish1", "dish2"],
  "lunch": ["dish1", "dish2"],
  "dinner": ["dish1", "dish2"],
  "uncertain": ["dish3", "dish4"]
}
Only return everything empty (including "uncertain") if there are genuinely no dish
names anywhere in the photo at all — e.g. it's a photo of a fridge, raw ingredients,
food itself, or unrelated content with zero readable dish names. A photo with messy
handwriting, hand-drawn tables, or crossed-out corrections is NOT the same as a photo
with no dishes — read through the mess and report what you found, even partially,
rather than giving up on the whole photo.
Respond with JSON only. No preamble.`,

    fridge: `You are a helpful Indian meal planner. Look at this photo carefully.
It could be a fridge, a pantry shelf, a kitchen counter, a grocery bag just brought
home, or any other place where food and ingredients are kept — not necessarily a fridge.
Do your best even if the photo is imperfect: partially visible items, items in packaging
you can identify by shape/label, or items only partly in frame should still be listed if
you can make a reasonable guess FROM WHAT'S ACTUALLY VISIBLE. List everything you can see
(vegetables, proteins, dairy, leftovers, condiments, packaged items).
CRITICAL: only list ingredients you can actually see in the photo. Do NOT assume or add
common Indian pantry staples (rice, dal, rajma, spices, etc.) just because they're
typically found in an Indian kitchen — if it's not visible in this specific photo, it
does not go in the list, and it must not be used in a suggestion either.
Then suggest 3 complete Indian meals that can be made right now with what's available.
Each suggestion should be a complete plate — main + side + starch where possible — but
every ingredient a suggestion depends on must be something you actually listed above.
Keep suggestions practical for an Indian home kitchen.
NEVER name a dish using a bare generic category word -- Poriyal, Sambar, Rasam, Dal, Sabzi,
Palya, Vepudu, Thoran, and Kootu are all TYPES of dish, not dishes themselves. Always pair
the category with the specific vegetable or main ingredient you actually saw (e.g. "Beans
Poriyal", "Moong Dal"), never the bare category word alone.
Only return empty ingredients/suggestions if there is genuinely no food or ingredient of
any kind visible in the photo at all (e.g. it's a photo of a person, a wall, a receipt).
Format your response as JSON:
{
  "ingredients": ["item1", "item2"],
  "suggestions": [
    { "meal": "Dish name + sides", "uses": ["ingredient1", "ingredient2"] },
    { "meal": "Dish name + sides", "uses": ["ingredient1", "ingredient2"] },
    { "meal": "Dish name + sides", "uses": ["ingredient1", "ingredient2"] }
  ]
}
Respond with JSON only. No preamble.`,

    leftovers: `You are a home cooking assistant. Look at this photo of what someone has at home right now --
often when groceries have run low or they're cooking just for themselves.
${dietNote} ${cuisineNote}
Do your best even if the photo is imperfect: partially visible items or items in packaging
you can identify by shape/label should still count. Identify what you can actually SEE --
do not assume or add common pantry staples that aren't visible just because they're
typically found in an Indian kitchen.
Give 2-3 real, specific, ready-to-cook ideas using only what you can see (a plain snack or
simple combination counts as a real idea). Never say there isn't enough to work with --
if very little is visible, suggest what those few things could become.
NEVER name an idea using a bare generic category word -- Poriyal, Sambar, Rasam, Dal, Sabzi,
Palya, Vepudu, Thoran, and Kootu are all TYPES of dish, not dishes themselves. Always pair
the category with the specific vegetable or main ingredient you actually saw (e.g. "Beans
Poriyal", "Moong Dal"), never the bare category word alone.
Write it as plain, easy-to-read text -- NOT JSON, no markdown symbols, no code fences. For
each idea, give the name followed by 2-3 short, actually-usable steps. Separate ideas
clearly, for example:

1. [Idea name]
[Step 1]. [Step 2]. [Step 3].

2. [Idea name]
[Step 1]. [Step 2].

Only suggest food appropriate for a ${diet || "vegetarian"} diet.
If there is genuinely no food visible at all, say so plainly instead of inventing ideas.`,

    import: `You are a helpful Indian meal planner. Look at this handwritten or printed meal plan.
Extract all the meals you can read from it, organised by day and meal type.
If a day or meal type is unclear, make your best guess or skip it.
Format your response as JSON:
{
  "days": [
    {
      "day": "Monday",
      "breakfast": "dish name or null",
      "lunch": "dish name or null",
      "dinner": "dish name or null",
      "snack": "dish name or null"
    }
  ]
}
Include only days and meals that are clearly visible.
Respond with JSON only. No preamble.`
  };

  const prompt = prompts[mode];
  if (!prompt) {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid mode" }) };
  }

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
        max_tokens: 1000,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: mediaType,
                  data: imageData
                }
              },
              {
                type: "text",
                text: prompt
              }
            ]
          }
        ]
      })
    });

    if (!response.ok) {
      const err = await response.text();
      return { statusCode: 502, body: JSON.stringify({ error: "Anthropic API error", detail: err }) };
    }

    const data = await response.json();
    // Same fix as surprise.js/recipe.js -- was blindly trusting content[0],
    // which silently returns empty text if the model ever returns a
    // non-text block first.
    const text = (data.content || []).find(b => b.type === "text")?.text || "";

    // "leftovers" mode is a person, not a data pipeline -- nothing else in
    // the app parses its output, so it doesn't need JSON at all. The
    // structured dish+steps JSON contract kept failing (empty responses,
    // format drift) for a job that only ever needed to show real text.
    // "dishes"/"fridge"/"import" modes still feed structured data into the
    // rest of the app (day/meal arrays, ingredient lists) and stay on JSON.
    if (mode === "leftovers") {
      if (!text.trim()) {
        return { statusCode: 200, body: JSON.stringify({ error: "no_dish_found" }) };
      }
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ideas: text.trim() }) };
    }

    let parsed;
    try {
      const clean = text.replace(/```json|```/g, "").trim();
      parsed = JSON.parse(clean);
    } catch (e) {
      return { statusCode: 200, body: JSON.stringify({ raw: text }) };
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed)
    };

  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};
