# Paired draft comparison and word budget

## Paired draft comparison

Use this when the user asks to scan both the original and the revision. A comparison without scans stays local: use the review checklist in [writing workspace](writing-workspace.md) and call no tool.

1. Get both drafts from the conversation. Ask if one is missing or if it is unclear which is the original. Each draft may have at most 12,000 characters.
2. Before scanning, say that both drafts go to Humanizer PRO and ZeroGPT, that no words are deducted, and that each scan counts toward the account's scan limit. Respect a local-only request.
3. Call `scan_ai_detection` once per distinct draft, original first. If the drafts are identical, scan once and reuse the result. Never retry a failed scan. Never call `humanize_text` for a comparison.
4. Accept a score only if the result is valid and its `wordCount` matches the draft's word count (split on whitespace). Otherwise write "Scan unavailable" for that draft. The service may scan only the first part of a long draft on some plans; the word count shows this.
5. Run the review checklist on the two drafts, plus any phrases the user requires (exact, case-sensitive). Also read for changed units, names, dates, uncertainty and negations, and quote the source and the revision around each important change.

Present the changes first, then the scores:

| Draft | Words | Estimated AI-likeness |
| --- | --- | --- |
| Original | its word count | its `aiScore`, or "Scan unavailable" |
| Revision | its word count | its `aiScore`, or "Scan unavailable" |

Give the revision score minus the original score in percentage points only when both scores are valid. Equal scores can hide an important change, such as a capacity of 24 becoming 42. A lower score is not a goal, and a score never proves who wrote a text. Add the required uncertainty line from the skill.

If the user asks for a report file, follow the HTML rules in [processing/results](editing-and-results.md). Say first that the file will contain both drafts.

## Word budget

Use this when the user asks whether their balance covers one or more rewrites.

1. Use the word counts the user gives, or count whitespace-separated words yourself. Keep the user's order.
2. Call `check_word_balance` once with `draftWordCounts`: 1 to 50 whole numbers, each from 1 to 12,000. Send counts only, never draft text.
3. Show `totalAvailable`, `wordsRequired`, how many drafts fit in order (`draftsCoveredInOrder`), and either `remainingAfter` or `shortfall`. Counting stops at the first draft that does not fit.
4. Say that this is an estimate for one pass per draft and that nothing was reserved or charged.

Example: drafts of 800, 500 and 300 words against a balance of 1,000 words need 1,600 words. The first draft fits and the balance is 600 words short.

For more than 50 drafts, or a count above 12,000, call the tool with no arguments, do the sum yourself and label it as your estimate. A budget check never authorizes a rewrite, and the plugin cannot buy or add words.

## Rewrite with scans before and after

Only when the user asks for all three steps: explain the services, the saved history and the word cost, and get confirmation. Check the budget first and stop if it is short. Scan the original and stop before any charge if that scan fails. Run one rewrite, then scan its exact output. If the last scan fails, keep the rewrite, show the partial comparison and do not charge again to replace the scan.
