# Vaara — Architecture Notes

For future Claude sessions (or any dev) picking this project up. One file, kept honest and current — update it when things change, don't let it rot.

## What this is

Single-file web app: `index.html` contains all HTML/CSS/JS. No build step, no framework, no bundler. Deployed to Netlify as a static site. Two serverless functions live in `netlify/functions/`.

**Why single-file:** simplicity for a solo-maintained side project. Don't suggest splitting it into modules/components unless explicitly asked — that's a real tradeoff decision, not an obvious improvement.

## Data model — no backend, no accounts (identity is Google, not a real account system)

Everything still lives in the browser's `localStorage`. There is no database, no server-side user record beyond the `profile.js` blob keyed by email. Key implications:
- A user's profile, trial state, and subscription status only exist on their own device/browser.
- Switching browsers or clearing storage = starting over, UNLESS they sign back in with the same Google account (see "Identity / sign-in" below) — that's now the recovery path, not manual email restore.
- `vaara_profile`, `vaara_trial_start`, `vaara_sub`, `vaara_owner`, `vaara_history_*` are the relevant localStorage keys.

## Onboarding — minimal flow vs full refinement flow

As of the onboarding shrink: a genuine first-time signup now only ever sees **step 0** — name, servings, city, household diet, and the T&C checkbox. Hitting Continue there calls `continueFromStep0()`, which calls `finish()` directly, skipping steps 1–4 entirely. This relies on defaults already baked into `finish()` for everything else (cuisine, heaviness, staple, dinnerCarb, leftoverAware, pantryStockup, batterPrep, protein target, egg style/count, meals-to-plan, custom dishes, avoid list) — those fields were already handled gracefully as optional even before this change, so nothing new had to be added to support skipping them.

**Real bug found and fixed as part of this**: the old fallback when cuisine was left blank was `["south-indian"]` — but nothing in the actual meal-pool lookups (`getSnackPool()` etc.) checks for that string; they check `"kerala"`/`"tamil"`/`"karnataka"`/`"andhra"`/`"north-indian"` etc. individually. So skipping cuisine silently produced degraded, generic meal pools. Since the new minimal flow skips cuisine by design for every signup (not just the rare person who left it blank before), this needed a real fix: `inferCuisineFromCity()` now maps city → a real cuisine key (Bangalore→karnataka, Chennai→tamil, Mumbai→maharashtrian, etc.), falling back to `"tamil"` only for unrecognized cities — matching the same safe-default pattern already used elsewhere in the pool logic, not a new invented one.

**`isEditingSettings`** (global flag) distinguishes the two paths: false for a fresh signup (minimal flow, set in `handleGoogleCredential()`'s new-signup branch and in `resetApp()`), true when someone taps Settings to refine preferences (`editSettings()`) — which still walks the full step 0→1→2→3→4 flow exactly as before, since all the original fields still exist in the DOM, just no longer shown to a first-time signup. `continueFromStep0()` checks this flag to decide whether Continue on step 0 goes straight to `finish()` or proceeds to step 1 via `goNext(0)`. The progress dots (`#ob-progress-dots`) are hidden by default and only shown during the multi-step editing flow, since a single-screen fresh signup showing "step 1 of 5" would be actively misleading.

## Identity / sign-in

As of the Google Sign-In change: onboarding no longer opens on a form. It opens on `#auth-gate`, a "Sign in with Google" button (Google Identity Services, `google.accounts.id`). Flow, in `handleGoogleCredential()`:
1. Google returns a JWT; `decodeJwtPayload()` decodes it **client-side only, no signature verification** — same trust model as `OWNER_KEY` below, fine for a personal app, not a pattern to reuse anywhere real auth matters.
2. The verified email is checked against `profile.js` (GET) BEFORE any onboarding field is shown.
3. Match found → `profile = data.profile; launchApp()` directly. No onboarding form is ever rendered for a returning user, on any device — this is what fixes both "asked to fill everything in again" and "doesn't land on my current plan."
4. No match → `#onboarding-form` (the old step 0–4 flow) is revealed, with `googleAuthEmail` already set — the step-4 email field is gone, replaced by a read-only "Signed in as ..." display. `finish()` reads `googleAuthEmail`, not a form field, and refuses to run if it's unset (shouldn't be reachable, but guarded).
5. Real server errors (not "no profile found") fail closed — show an error + retry button rather than falling through to a blank form that could overwrite a real profile.

**GOOGLE_CLIENT_ID is a placeholder** (`REPLACE_WITH_YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com`, search for it near the top of the `GOOGLE SIGN-IN` script section) until a real OAuth Client ID from Google Cloud Console is dropped in, with `https://vaaram.netlify.app` as an authorized JavaScript origin. Sign-in will not work until that's done.

**Legacy path:** `showRestoreByEmail()` (a `prompt()`-based manual email lookup) still exists, reachable via a small link under the sign-in button ("Used Vaara before Google sign-in? Restore the old way"). It's for people who signed up before this change with a non-Gmail address that a Google sign-in won't match. It has no ownership verification — anyone who knows/guesses an email can pull that profile. Don't remove it without a migration plan for pre-existing users; don't expand its visibility either.

**`editSettings()` and `resetApp()`:** editSettings() (an already-logged-in user tweaking preferences) skips the auth gate and reuses `googleAuthEmail = profile.email`. `resetApp()` ("clear everything and start fresh") clears `googleAuthEmail` and sends the person back through the real Google gate — a genuine fresh start, not just a form reset.

## The `profile` object

Assembled in `finish()` (onboarding completion) and `editSettings()` (returning users). Key fields:
- `city` — either an Indian city name, or `"us"` (used for both the USA and Elsewhere onboarding chips — see `isUS()`)
- `diet`, `householdDiets`, `cuisine[]` (array — multi-select merges dish pools across cuisines)
- `heaviness`, `dinnerCarb` (`"either"` / `"no-rice"`), `leftoverAware` (`"off"` / `"on"`)
- `selfReportedRegion` — separate from `city`, captures which onboarding chip (USA vs Elsewhere) they actually clicked, for signup tracking
- `tncConsent` — `{accepted, timestamp, userAgent, platform, language, screen}`, recorded once at signup
- `customBfast`/`customLunch`/`customDinner`/`avoid` — user-typed or voice/photo-captured dish lists

## Dish database — how pools are built

- `REGIONAL_LUNCH`, `REGIONAL_LUNCH_EXTRA`, `REGIONAL_DINNER`, `REGIONAL_BFAST` — each keyed by cuisine (`kerala`, `tamil`, `karnataka`, `andhra`, `north-indian`, `maharashtrian`, `gujarati`, `bengali`, `continental`, `goan`, `northeast`, `coorgi`, `mangalorean`)
- `BFAST_BASE`, `DINNER_BASE`, `LUNCH_BASE` — generic diet-only fallbacks, used only when no cuisine matches
- `getBfastPool()` / `getLunchPool()` / `getDinnerPool()` — build the actual pool for the current profile: merge selected cuisines, apply diet filter, apply `filterUSUnavailable()`, apply the `dinnerCarb`/`leftoverAware` preferences (dinner only), apply the never-suggest and avoid lists
- Dish string format: `"Name + Side + Side + Side"` for lunch/breakfast, `"Name + Side + Side|protein_type|protein_grams"` for dinner (pipe-delimited suffix carries protein data)
- **Regional coherence matters**: don't pair a clearly-North-Indian entrée (Chana Masala, Rajma, Dal Makhani, Paneer dishes) with a region-locked South Indian side (Thoran = Kerala, Palya = Karnataka) in the same dish string. This was a real bug found in production data, not a style nitpick — check new dishes against this before adding them.

## Diet safety — this actually matters

`dietFilter()` is the single source of truth for excluding meat from vegetarian/vegan/Jain diets. It checks: chicken, mutton, fish, prawn, keema, meat, pork, duck, sausage, bacon, ham, crab, sorpotel, pandi. **Every pool-building function must call it** — `getDinnerPool()` originally didn't, which meant pork dishes (Sorpotel, Pandi Curry) could be served to vegetarians. If you add a new pool-building function, call `dietFilter()` in it. If you add a new meat-adjacent dish, check the keyword list catches it.

## US / outside-India handling

- `isUS()` → `profile.city === "us"`. This single boolean drives: PayPal pricing ($5/mo, $12/quarter) vs Razorpay (₹49/99/249), Instacart/Weee!/Walmart+ grocery links vs BigBasket, produce name substitutions (cilantro not coriander), and `filterUSUnavailable()` (excludes dishes with genuinely no path to market abroad — manathakkali, vathal, gongura, pandi curry, kaad manga, jadoh, kangshoi, eri polu, dohneiiong, khar)
- `US_SUBSTITUTIONS` / `getSubstitution()` — different from the above: these are hard-to-find-but-sourceable ingredients (curry leaves, jaggery, methi, etc.), shown as an inline note on the shopping list, not excluded from the pool
- There's no country granularity beyond US-or-not — a UK/Canada/Australia user currently gets the same "us" treatment. Known limitation, not yet worth fixing without real signups from those countries (see chat history for the reasoning).

## Payment links

Hardcoded URLs in the Subscribe tab, not dynamically generated:
- Razorpay (India): weekly/monthly/quarterly `rzp.io` links
- PayPal (outside India): two Payment Links created via PayPal Business's "Create Payment Links and Buttons" tool (not PayPal.me — that doesn't reliably lock the amount)
- Clicking a payment link only sets subscription state to `"pending"` (see `markSubscribed()`) — there is no webhook confirming actual payment. Activating a real subscriber after they pay is a manual step, done by editing their `vaara_sub` localStorage entry or equivalent. This is a known, accepted gap, not an oversight.

## Owner access

Visit `?vaaraowner=<key>` once (key is in the code, search `OWNER_KEY`) to permanently bypass the trial/paywall on that browser. Client-side only, not real auth — fine for a personal app, not something to rely on for anything sensitive.

## Serverless functions

- `vision.js` — calls the Anthropic API (vision) to read dish names from an uploaded photo. API key is server-side only (`process.env.ANTHROPIC_API_KEY`), never exposed to the client — keep it that way.
- `track.js` — logs funnel events (signup, restore, paywall hits, etc.) to a Netlify Blobs store (`vaara-events`), day-bucketed plus a running per-event counter, so `stats.js` can summarize without re-reading everything. Also mirrors each event to `console.log` for quick live-tailing, but Blobs (not the logs) is the actual durable record.
- Both functions check the request's `Origin`/`Referer` header against `vaaram.netlify.app` and reject anything else with a 403. This isn't foolproof (headers can be spoofed by a determined attacker with curl), but it stops casual abuse — specifically, someone hammering `vision.js` directly to run up the real Anthropic API bill, bypassing the app's UI entirely.

## Things that are known gaps, not bugs to "discover" again

- No real accounts — localStorage only (see Data model above)
- No payment webhook — manual activation (see Payment links above)
- Country granularity stops at "US or not" (see US handling above)
- Perishables aren't quantity-aware — shopping list shows ingredient names, not "you need 40g of this, buy the standard 250g pack"
- No batter-day correlation (idli/dosa batter prep spanning multiple breakfasts) — discussed, not yet built
- No Sunday pantry-stocking-aware planning — discussed, not yet built

## In-app navigation (Back button)

`switchTab()` now pushes a real `history.pushState` entry on every tab change except when called from the popstate handler itself (`_skipHistory=true`, to avoid a duplicate push). The `popstate` listener (originally onboarding-only) now also handles the main app: if the active tab isn't `plan`, back returns to `plan` instead of falling through to the browser default. Previously there was NO history entry for any post-onboarding navigation, so the hardware/gesture back button had nothing to pop — on Android this exited the installed PWA outright (the "plan disappears" reports), and on iOS home-screen PWAs there's no back gesture at all, so a stuck screen was a dead end.

There's also now a persistent on-screen `#app-back-btn` ("← Back to Plan"), shown whenever the active tab isn't Plan, calling `switchTab('plan')` directly. This exists because relying solely on hardware/gesture back is unreliable across iOS vs Android vs installed-PWA contexts — an explicit tappable element works identically everywhere. Toggled in `switchTab()`.

Locked-day persistence (`plan[i].locked`) was already correct before this fix — preserved through `generatePlan()` and saved via `savePlanState()` on every `toggleLock()`. It likely *felt* broken purely because of the navigation bug above (the app exiting outright reads as "my plan got wiped").

## Per-meal protein breakdown

`estimateProtein(day)` now stores `day.bfastG` / `day.lunchG` / `day.dinnerG` / `day.snackG` as a side effect (previously computed the same numbers internally but discarded them, returning only the summed total). `renderPlan()` shows these as a small breakdown row under the protein bar. `PROTEIN_ADDONS` expanded from 14 to 25 entries — same diet-tag pattern as before, just more variety (moong dal chilla, sattu, hung curd, cottage cheese bhurji, edamame, fish, etc.).

## Copy a meal to another date

New: `startCopy(di,field)` / `cancelCopy()` / `applyCopy(targetIdx)`, plus a `copyingCell` global (mirrors the existing `editingCell` pattern). A ⧉ icon next to each meal cell (Breakfast/Lunch/Dinner/Snack, real dishes only — not "Out / Flexible") swaps that cell into a row of tappable day chips; tapping one copies the dish + its protein metadata into that day and re-saves. Respects locks — copying into a locked day is blocked with a toast, matching the existing lock semantics elsewhere. There was previously no way to move a dish to a different date at all, only edit-in-place or regenerate-away.

## Weekly "what do you want to eat" note

New global `weekNote`, persisted in `vaara_plan_state` alongside `plan`/`startDate` (same save/load functions, same shape). Cleared in `changeWeek()` (genuinely new week = fresh prompt), preserved through `regenAll()` (same week, just re-rolling dishes — the ask shouldn't vanish because dishes got reshuffled).

UI lives at the top of the Plan tab, above the day cards, per explicit request ("appear on top of every week"). Does two things: (1) always shown automatically on the Send to Cook tab (`renderCook()` prepends it to the translated message, all four languages, since it's prepended once rather than baked into each `COOK_TRANSLATIONS` function), and (2) can be placed directly into an actual meal slot via "+ Put this in the plan" — reuses the exact day-chip picker pattern from the copy-to-date feature (`toggleWeekNoteAdd()` / `placeWeekNoteDish()`), so a typed dish becomes a real plan entry, not just a hope. Respects locks the same way copy does.

## Community dish exchange

New: `netlify/functions/community.js` — a fourth Netlify Blobs store (`vaara-community`, alongside profiles/subscriptions/events), keyed `post:<citySlug>:<timestamp>-<random>` so listing by city prefix returns posts in chronological order without a separate index. GET returns recent posts for a city; POST adds one. No auth beyond what the app already has — reuses `profile.city` directly.

This exists because of a real, repeated signal, not a guess: Pawan's mother telling his wife she "just wanted company while cooking" — the third independent mention of cooking-as-lonely in this project's history (alongside a sister who cooks for one, and cooks doing the same rote dishes for years). The feature doesn't try to solve loneliness directly. It gives a household a low-effort way to see that someone else nearby made something today too, and optionally borrow from it.

Deliberately minimal, on purpose, matching the project's existing instinct to not over-build: text only, no photos (keeps moderation surface near zero), no phone numbers or exact addresses, just a city and a self-chosen name/nickname. `MAX_NOTE_LEN`/`MAX_NAME_LEN` caps and `slugCity()` sanitization are the only real defenses — if this gets genuine usage, THEN it earns photos, replies, or likes. Not before.

Frontend lives in a collapsed panel on the Plan tab, right below the weekly note box — not a new top-level tab. The tab bar already has 8; a 9th is real surface-area growth that deserves its own explicit decision, not something to bolt on quietly while building something else.

## Cooking companions (quick-dial for help or company)

`profile.companions = [{name, label, phone}]`, saved in `localStorage.vaara_profile` alongside every other profile field — no new storage mechanism. Panel sits right below the community dish exchange on the Plan tab, same collapsed pattern.

**The one thing to never break here:** WhatsApp has no public deep link that starts a call directly. `wa.me/<number>` only opens a *chat* with that contact, pre-filled — the call itself still needs a manual tap on WhatsApp's own video icon once the chat opens. The button is labelled "Message to video call," not "Video call," on purpose — it promises exactly what it does. If a future session is tempted to rename this to sound more automatic, don't — that would be advertising a capability WhatsApp doesn't expose.

Explicitly NOT built, and shouldn't be without a real conversation first: video calling between strangers/other Vaara households. That's a different product — real WebRTC infrastructure, real per-minute costs, and a genuine safety surface in an app used by households with kids present. What's here only ever calls someone the user already knows and added themselves.

## Music/podcast suggestion

Not a player — deliberately. Vaara can't license Spotify or Apple Music, and shouldn't try to; the person almost certainly already has a music app open. `openMusicSuggestion()` opens an honest Spotify *search* — `open.spotify.com/search/cooking playlist` or `.../cooking podcast`. No API keys, no curated playlist list to maintain, no backend call.

Deliberately generic, not personalized to cuisine — an earlier version mapped `profile.cuisine` to a guessed spoken language (Kannada, Tamil, etc.) and showed it in the label. Pulled that out: cuisine preference isn't the same thing as language spoken at home, and confidently guessing wrong there is worse than staying generic. If a future session is tempted to re-add personalization here, make sure it's actually correct data (a real language field, not an inferred one) before showing it back to the person.

## When picking this project back up

Grep first, don't assume. Line numbers shift constantly as the file grows — every function reference above is by name, not line number, on purpose. If something in this doc turns out stale, fix the doc in the same session, don't leave it wrong for the next person (or the next Claude).

## Named sambar varieties (from a real "what sambhar" complaint)

`REGIONAL_LUNCH` used to have several bare `"Sambar + Rice + ..."` entries in `kerala`, `tamil`, `karnataka`, and `andhra` — no variety name, just "Sambar." A user complaint ("now it says only sambhar, what sambhar") named this directly. Fixed by replacing those bare entries with named regional varieties (Varutharacha Sambar for Kerala, Udupi Style Mixed Vegetable Sambar for Karnataka, Mukkala Pulusu for Andhra) and adding several more as new entries — Vengaya Sambar, Coimbatore Style Sambar, Arachuvitta Sambar, Murungakkai Vendhaya Keerai Sambar, Murungai Keerai Sambar, Kollu Sambar, Raw Mango Sambar (all Tamil), Huli Soppu Saaru, Nuggekai Kharbyaali, Alasande Kaalu Saaru (Karnataka), and Bendekayi Koddel (Mangalorean — its own separate cuisine key from Karnataka, matching the existing chip split). Names and regional attribution sourced from Archana's Kitchen recipe titles, spot-verified by fetching a sample of the source pages rather than trusting URL slugs alone.

Deliberately left alone: the two bare `"Sambar + Rice + ..."` entries still in the `goan` and `coorgi` pools. There, sambar is a minor borrowed side dish in someone else's regional identity meal, not the dish carrying the plate — different situation from a South Indian cuisine user seeing "Sambar" as their main dish repeatedly, which was the actual complaint.

Worth knowing if more get added later: `Alasande Kaalu Saaru` is technically a Rasam/Saaru-style dish by Archana's Kitchen's own categorization, not a true sambar — included anyway since it's a real, named South Indian legume dish matching what was asked for, but don't assume every "sambar-adjacent" link is definitionally a sambar without checking.

A second batch of 12 more named sambars came in right after — added the same way (Cheriya Ulli Sambar to Kerala, Udupi Style Sambar with Thondekayi Badnekayi to Karnataka, the rest to Tamil). This round, Archana's Kitchen started blocking automated fetches (bot detection) after the first round's requests, so these were derived from URL slugs alone, not independently re-verified against the live page the way the first batch was. Two of them — `Mixed Vegetable Sambar` and `Beetroot Sambar` — had no regional signal in their URL at all, so which cuisine pool they landed in (Karnataka and Tamil respectively) was a judgment call, not a confirmed fact. Worth a final human check on those two specifically if it matters.

## Lunch/dinner staple split (fixed a real bug from a real user report)

Onboarding used to ask ONE question, "Your daily staple" (chapati/rice/both), and `applyStapleBias()` applied that single value identically to both `getLunchPool()` and `getDinnerPool()`. Real bug, reported by an actual user (Pawan's sister): a South Indian household that eats rice at lunch and chapati at dinner — an extremely common real pattern — had no way to express that. Whatever they picked got forced onto both meals, crushing their actual regional lunch cuisine (mostly rice-based) if they'd picked chapati, or vice versa for dinner.

Fixed by splitting into `profile.stapleLunch` and `profile.stapleDinner`, each independently settable via two separate onboarding chip groups (`#staple-lunch-chips`, `#staple-dinner-chips`). `applyStapleBias(pool, meal)` now takes a `meal` argument and reads the matching field, **falling back to the old single `profile.staple` if the new fields aren't set** — this matters: it means existing users who onboarded before this fix keep their exact prior behavior unchanged (no silent behavior shift for people who weren't complaining), while anyone who re-visits onboarding, or any new signup, gets the correct per-meal split. Same fallback pattern applied to `completeMeal(name, meal)`, which had the identical bug for auto-completing single-word custom dish entries.

The old `profile.staple` field is still written on save (harmless, costs nothing) in case anything else ever reads it, but the two new fields are what actually drive dish selection now.

## Shopping list retailer links (fixed a real bug tonight)

`renderShopping()` builds a BigBasket or Instacart link per item. The BigBasket URL was stale — `/ps/?q=X` is not BigBasket's real search endpoint and likely never returned real results. Verified live and replaced with the actual current format: `bigbasket.com/ss/{query}/`.

Instacart is different, and worth understanding before touching this again: **there is no public, universal Instacart search URL.** Their own developer docs confirm search is always scoped to a specific store the customer has already selected — there's no cross-store search entry point for outside sites to link into. The old `/store/s?k=` pattern was never a real documented endpoint. Rather than leave a fake search link or a homepage link that didn't earn its place, **Pawan chose to remove the Instacart button entirely** for non-India users — no per-item retailer link shows for that segment now. If this is worth building properly later, it needs an actual per-store integration via Instacart's Developer Platform API (requires an API key and a specific `retailer_slug`), not another guessed URL. Non-India users still see the "Other options" banner above the list (Weee!, Walmart+, Amazon Fresh) — those weren't part of the original shopping-list bug.

Also fixed in the same pass: the "Amazon Fresh" link in that banner was `amazon.com/fmc/storefront`, which couldn't be independently confirmed as a real current page — a deep, undocumented path, the same category of risk as the BigBasket bug. Worth knowing too: Amazon Fresh closed its physical stores in early 2026, shifting to online-only delivery, so this whole area of Amazon's site was genuinely in flux. Replaced with `amazon.com/grocery`, which Amazon's own official customer service documentation names directly as the real entry point for grocery delivery. Couldn't independently re-load the page myself (Amazon blocks automated fetching), but the URL is sourced from Amazon's own help content, not guessed.
