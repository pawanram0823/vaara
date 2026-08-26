exports.handler = async function (event, context) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  // Only accept calls that actually came from the Vaara site itself — not a
  // foolproof defense (headers can be spoofed by a determined attacker), but it
  // stops casual/scripted abuse from anyone who finds this URL directly and
  // hammers it, which would otherwise run up the real Anthropic API bill.
  const allowedOrigins = ["https://vaaram.netlify.app"];
  const origin = event.headers.origin || event.headers.referer || "";
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o));
  if (!isAllowed) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }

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

    leftovers: `You are a helpful Indian meal planner. Look at this photo of leftover ingredients or food.
${dietNote} ${cuisineNote}
Do your best even if the photo is imperfect: partially visible items or items in packaging
you can identify by shape/label should still count. Identify what you can actually SEE —
do not assume or add common pantry staples that aren't visible just because they're
typically found in an Indian kitchen. Suggest ONE specific Indian dish that can be made
using only the ingredients you actually identified.
This person wants to cook RIGHT NOW with what's in front of them, not add something to a
future plan -- so include real, actually-usable steps, not just a name.
Format your response as JSON:
{
  "ingredients": ["item1", "item2"],
  "suggestions": [{ "dish": "One specific dish name", "steps": ["first step", "second step"] }]
}
Only suggest dishes appropriate for a ${diet || "vegetarian"} diet.
Only return empty ingredients/suggestions if there is genuinely no food visible at all.
Respond with JSON only. No preamble.`,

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
    const text = data.content?.[0]?.text || "";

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
