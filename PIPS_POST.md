# Pip's Post (branch `pips-post`, not deployed)

Page: `pips-post.html`. Function: `netlify/functions/pips-post.js`. Rules as code: `netlify/functions/_pips-rules.js`. Tests: `tests/pipsPost.test.js`.
Source of the rules: the "Pip's rules and topics" doc.

## What v1 does
- Parent types a first name and the child's question. Free, no login.
- Refusal list is checked in code first; a refused question never reaches a model.
- Writer model fills fields only. Code checks icons, counts, sentence length, dashes, forbidden words, risky real-life words. A second model (checker) must explicitly approve. One retry with the checker's reason. Then a fixed library mission.
- The model never sees the child's name. The page adds it to the greeting.
- Stores nothing: no question, name or mission.

## Not built yet (each needs a decision)
- Shared library and Sunday auditor: they need stored missions. v1 stores none, so there is nothing to audit. Per the doc, this also means the "Remove my child's mission" button is unnecessary for now.
- Real rate limit: the per-instance limit is best effort only. Needs a Netlify rate-limit rule or a stored counter.
- Tamil, crossword, colour-by-number, picture icons from the printed set (v1 uses emoji from a fixed 52-key list).
- Kill switches (need stored weekly counts).

## Before it goes live
Set `ANTHROPIC_API_KEY` (already used by recipe.js). Pawan says "deploy" first. DPDP check by a lawyer before any charging.
