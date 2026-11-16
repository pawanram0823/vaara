exports.handler = async (event) => {
  // Only the Vaara site itself may call this (it spends the Anthropic/Sarvam balance). Headers can be spoofed, so the
  // per-IP limit below is the second lock: a loop from one address stops after a handful of calls.
  {
    const origin = (event.headers && (event.headers.origin || event.headers.referer)) || "";
    if (!require("./_allowed-origins").some(o => origin.startsWith(o))) return { statusCode: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }
  if (await require("./_rate-limit").overLimit(event, "surprise", 30, 10 * 60 * 1000)) return require("./_rate-limit").TOO_MANY;
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

  if (!ANTHROPIC_API_KEY) {
    return { statusCode: 500, body: JSON.stringify({ error: "API key not configured on server" }) };
  }

  const { prompt, diet, cuisine, mode, householdContext, avoid, lang } = JSON.parse(event.body || "{}");
  // The person may speak or type in Hindi, Kannada or Tamil. The dish name stays in English (the plan,
  // diet checks and shopping list all work from English names); only the one-line reason is in their language.
  const replyLanguage = { hi: "Hindi", kn: "Kannada", ta: "Tamil" }[lang] || "";
  if (!prompt || !prompt.trim()) {
    return { statusCode: 400, body: JSON.stringify({ error: "No ingredients provided" }) };
  }

  const safeDiet = diet || "eggetarian";
  const safeCuisine = cuisine || "south indian";

  // The compounding context layer: a short, factual summary of what THIS
  // household actually keeps, swaps, and repeats over time (see
  // household-memory.js), injected into the prompt so suggestions get
  // better at this specific family the longer Vaara is used -- not just
  // "an eggetarian South Indian household" in the abstract, which is all
  // the prompt had to go on before this existed. Empty string if there's
  // no history yet (new user, or the fetch failed) -- the prompt reads
  // fine either way.
  let householdContextLine = "";
  if (householdContext) {
    const parts = [];
    if (householdContext.favorites && householdContext.favorites.length) {
      parts.push(`This household has consistently kept and enjoyed: ${householdContext.favorites.join(", ")}. Lean toward similar dishes when relevant.`);
    }
    if (householdContext.avoid && householdContext.avoid.length) {
      parts.push(`This household has repeatedly swapped out: ${householdContext.avoid.join(", ")}. Avoid suggesting these or very similar dishes.`);
    }
    if (parts.length) {
      householdContextLine = `\n\nWhat you know about this specific household from past behavior: ${parts.join(" ")}`;
    }
  }

  // V01 (7 Oct 2026 audit): the person's own exclusions must reach the model,
  // not just be checked after the fact. The client also re-checks the answer.
  const avoidList = Array.isArray(avoid) ? avoid.map(a => String(a).trim().slice(0, 40)).filter(Boolean).slice(0, 30) : [];
  if (avoidList.length) {
    householdContextLine += `\n\nHARD RULE: never include, suggest or use any of these ingredients or dishes, in any form or under any other name: ${avoidList.join(", ")}.`;
  }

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
NEVER use a bare generic category word as the dish name -- Poriyal, Sambar, Rasam, Dal, Sabzi, Palya, Vepudu, Thoran, and Kootu are all TYPES of dish, not dishes themselves. Always name the specific vegetable or main ingredient with it (e.g. "Beans Poriyal", "Moong Dal", "Cabbage Thoran"), never the bare category word alone.
If the request is ambiguous or oddly worded, make your best guess at what they meant and proceed anyway — never refuse or ask a clarifying question.
If they say they already HAVE something at home (for example "I have leftover rice", "there is curd in the fridge"), suggest a dish that USES that up, so they do not have to cook it again, rather than a dish that needs it made fresh.
Only suggest dishes appropriate for a ${safeDiet} diet.${replyLanguage ? `\nWrite the "why" sentence in ${replyLanguage}. Keep the dish name itself in English.` : ""}
Respond with ONLY a JSON object, no other text before or after it, no markdown code fences:
{"dish": "specific dish name", "why": "one sentence why it fits the request", "time": "cooking time in minutes"}${householdContextLine}`
    : `You are a home cooking assistant. Someone has random leftover ingredients at home -- often when groceries have run low or they're cooking just for themselves -- and needs real ideas for what to make right now.
They typed: "${prompt}".
Their diet: ${safeDiet}. Their cuisine preference: ${safeCuisine}.
This text may contain just ingredients (e.g. "cauliflower, capsicum, paneer"), or it may also name a dish type, category or craving alongside the ingredients (e.g. "cabbage, carrot -- want a salad", "beans and onion, sambar ideas", "leftover rice, something for breakfast"). Read it both ways: first pull out every ingredient mentioned, then check separately whether a dish type/category was also named.
If a dish type or category was named, every idea you give back MUST be that type of dish (e.g. if they said "salad", give salads; if they said "sambar", give sambar variations) -- do not substitute a different kind of dish just because it's more familiar. If no dish type was named, use your own judgment on what best fits the ingredients, as before.
NEVER name an idea using a bare generic category word -- Poriyal, Sambar, Rasam, Dal, Sabzi, Palya, Vepudu, Thoran, and Kootu are all TYPES of dish, not dishes themselves. Always pair the category with the specific vegetable or main ingredient (e.g. "Beans Poriyal", "Moong Dal", "Cabbage Sabzi"), never the bare word alone -- even when the category itself was requested (e.g. "sambar ideas" should come back as "Drumstick Sambar" and "Brinjal Sambar", not two ideas both bluntly named "Sambar").
If any item is unclear, misspelled, or a brand name, make your best guess and use whichever ingredients you can identify -- never refuse or ask a clarifying question, and never say there isn't enough to work with.
Give 2-3 real, specific, ready-to-cook ideas using these ingredients (a plain snack or simple combination counts as a real idea -- it doesn't need to be an elaborate dish). Only suggest food appropriate for a ${safeDiet} diet.
Write it as plain, easy-to-read text -- NOT JSON, no markdown symbols, no code fences. For each idea, give the name followed by 2-3 short, actually-usable steps. Keep each idea's steps tight (aim for under 60 words per idea) so that all 2-3 complete ideas comfortably fit -- a finished shorter idea is always better than a longer one cut off mid-sentence. Separate the ideas clearly, for example:

1. [Idea name]
[Step 1]. [Step 2]. [Step 3].

2. [Idea name]
[Step 1]. [Step 2].${householdContextLine}`;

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
        // "craving" mode only ever returns one small JSON object
        // ({dish, why, time}) so 300 tokens is comfortable. "ingredients" mode
        // returns 2-3 full written-out ideas as prose -- 700 was cutting the
        // 2nd/3rd idea off mid-sentence (the bug this raise fixes). 1400
        // gives real headroom even for longer ingredient lists.
        max_tokens: mode === "craving" ? 300 : 1400,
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
    // Was: data.content?.[0]?.text -- assumed the first content block is
    // always the text block. If the model ever returns any other block
    // type first, that silently evaluates to an empty string regardless of
    // what the model actually said -- and every single AI feature in this
    // app failed identically today (different files, different prompt
    // formats, always empty text, always a normal "end_turn" completion),
    // which is exactly what this specific bug looks like. Now finds the
    // actual text block wherever it is instead of trusting position 0.
    const text = (data.content || []).find(b => b.type === "text")?.text || "";

    // "craving" mode still needs ONE resolved dish name to slot into a
    // specific weekly-plan meal slot -- that's a genuinely different job
    // (structured data going into plan[]) from "ingredients" mode, which
    // just needs to show real text to a person, nothing downstream parses
    // it. Keeping craving mode on JSON, but ingredients mode now returns
    // whatever plain text the model wrote, almost impossible to "fail" --
    // there's no strict shape to violate anymore. The single dish/steps
    // JSON contract kept breaking (empty responses, stray text, format
    // drift) because it demanded more structure than this job needs.
    if (mode === "craving") {
      let parsed;
      try {
        const clean = text.replace(/```json|```/g, "").trim();
        parsed = JSON.parse(clean);
      } catch (e) {
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (jsonMatch) { try { parsed = JSON.parse(jsonMatch[0]); } catch (e2) {} }
      }
      if (!parsed || !parsed.dish || !String(parsed.dish).trim()) {
        return { statusCode: 200, body: JSON.stringify({ error: "no_dish_found", raw: text, promptGiven: prompt }) };
      }
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dish: String(parsed.dish).trim(),
          why: parsed.why ? String(parsed.why).trim() : "",
          time: parsed.time ? String(parsed.time).trim() : ""
        })
      };
    }

    if (!text.trim()) {
      return { statusCode: 200, body: JSON.stringify({
        error: "no_dish_found",
        promptGiven: prompt,
        finishReason: data.stop_reason,
        // Full shape of what actually came back -- if content is a genuinely
        // empty array, that's an Anthropic-side issue (safety filter, account
        // problem) rather than anything in this code. If it has a block but
        // that block isn't type "text" (e.g. "thinking"), the code is
        // reading the wrong index. Either way, this settles which it is.
        contentBlocks: JSON.stringify(data.content || []).slice(0, 400),
        usage: JSON.stringify(data.usage || {})
      }) };
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ideas: text.trim() })
    };

  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: "server_exception", detail: err.message }) };
  }
};
