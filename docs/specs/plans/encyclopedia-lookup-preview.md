# Encyclopedia lookup: preview first, claims second, per-token budget

**Status: not implemented.** Starts from the lookup that already runs on this branch: one model call, a 45-second abort, a 90-second reclaim, `maxDuration` 120, and a row written only after the evidence quote is on the page. The contract to change is [`../capture/encyclopedia-lookup.md`](../capture/encyclopedia-lookup.md). This plan does not change that spec. The implementation PR updates the spec in the same change as the code.

The person gets the one-line summary and the preference flags on this label before citations finish. That preview stays on this label even when the evidence page does not name the ingredient. The shared alias is written only when that quote is on the page. The model abort and the reclaim window grow with the number of tokens actually sent, from a 45-second floor up to a cap.

```mermaid
sequenceDiagram
  participant Analyze
  participant Lookup as "POST /lookup"
  participant Run as "runEncyclopediaLookup"
  participant Profile as "profile call"
  participant Claims as "claims call"
  participant Read as "GET /captures/:id"

  Analyze->>Lookup: press Look up unknown ingredients
  Lookup->>Lookup: count tokens after alias resolution, claim with deadline
  Lookup-->>Analyze: 202 running + lookupDeadlineAt
  Lookup->>Run: after(response)
  Run->>Run: link tokens that already have one alias
  Run->>Profile: tokens with no preview
  Profile-->>Run: name, summary, origin, use, flags
  Run->>Run: write previews, leave matchStatus unknown
  Read-->>Analyze: poll shows name, summary, flags, alert
  Run->>Claims: every preview that still has no evidence
  Claims-->>Run: evidence and regulatory citations
  Run->>Run: download pages
  alt evidence quote is on the page
    Run->>Run: add alias, evidence, regulatory, set matched
  else page misses the name, or the claims call fails
    Run->>Run: leave the preview in place
  end
  Run-->>Read: lookupStatus finished
```

## Decisions

- Two model calls inside the same claim. The profile call returns the display name, the one-line summary, origin, manufacturer use, and flag codes. The claims call returns evidence and regulatory citations for tokens that already have a preview. Flags are not derived from citations, and the claims call does not receive the flag catalog and does not rewrite flags.
- A preview is an `Ingredient` plus `IngredientProfile` plus `IngredientFlag` rows, linked from this capture item. It has no alias, no evidence, and no regulatory row. `matchStatus` stays `unknown` until promotion, so the green matched pill still means the alias exists.
- Never clear. A claims timeout, a second HTTP 429, a refused URL, a download failure, and a page that does not name the ingredient all leave the preview on this label. The summary, the flags, and the dietary alert stay. No alias is written in those cases.
- Promotion is one transaction: alias, evidence, regulatory row when its own page names the ingredient, and `matchStatus` `matched`. A regulatory miss still promotes from the evidence page, as it does today.
- The next scan matches through aliases only. A preview is invisible to `processCapture`. Another label does not become matched until this row is promoted.
- The count `n` is tokens that will be sent: `unknown` items whose normalized form has zero aliases. Items with one alias are linked and not counted. Ambiguous items are not counted. The count is not the number of lines on the label.
- `n` is known before the `202`, from a read-only alias resolution. The claim stores `lookupDeadlineAt`. The runner does not extend that deadline.
- Each model call aborts at `abortMs` for its own token count, floored at 45 seconds and capped at 90 seconds. The profile call uses `n`. The claims call uses the number of previews it was given, which is at most `n`. The reclaim window reserved at claim time assumes the claims call also sees `n`, so a healthy worst case still finishes inside the deadline.
- `maxDuration` is a static export on the lookup route only. It moves once to the reclaim window at the abort cap. It is not computed per request.
- The error body stays `{ error: { code, message } }`. The deadline rides on the `202` and on the capture read, which is what the screen polls after a `409`.
- No new npm dependency. No queue, no worker, no change to label cleanup.

## Budget

Constants, one place in `packages/domain`, shared by the claim and both model calls:

| Name | Value | Role |
|---|---|---|
| `MODEL_FLOOR_MS` | 45_000 | Abort for one token. Today's model timeout. |
| `MODEL_PER_TOKEN_MS` | 5_000 | Added for each token after the first. |
| `MODEL_ABORT_CAP_MS` | 90_000 | Abort stops growing at 10 tokens (`45s + 9 × 5s`). |
| `MODEL_RETRY_WAIT_MS` | 10_000 | One wait after HTTP 429, per call. Unchanged. |
| `CITATION_SLACK_MS` | 20_000 | Parallel page downloads at 10 seconds, plus one followed redirect. |

```
abortMs(k) = min(90_000, 45_000 + 5_000 * max(k - 1, 0))   // k >= 1

reclaimMs(0) = 15_000
reclaimMs(n) = 2 * (abortMs(n) + 10_000 + abortMs(n)) + 20_000
             = 4 * abortMs(n) + 40_000
```

`reclaimMs(n)` is two full calls. Each call may spend an attempt, a 10-second 429 wait, and a retry. Citation slack is added once. `n = 0` means every unknown token already has an alias, so the runner only links rows.

| Tokens sent | Abort per call | Reclaim window |
|---|---|---|
| 0 | no model call | 15 seconds |
| 1 | 45 seconds | 220 seconds |
| 2 | 50 seconds | 240 seconds |
| 10 or more | 90 seconds | 400 seconds |

`export const maxDuration = 400` on `POST /api/captures/:id/lookup` only. 400 seconds is `reclaimMs` at the abort cap. A test imports the domain function and asserts `maxDuration === reclaimMs(10) / 1000`.

The 45-second floor is an abort, not a delay. A call that finishes sooner returns sooner. A hung profile call still waits up to its abort before the claims call starts. The screen stays on **Looking up ingredients…** until the run finishes.

## Deadline on the response

Append migration `packages/db/prisma/migrations/0005_lookup_deadline.sql`. Do not edit `0004_lookup_status.sql`.

On `Capture`:

- `lookup_deadline_at`: nullable timestamp. Null when a lookup has not been claimed.

`claimEncyclopediaLookup` sets `lookupStartedAt` and `lookupDeadlineAt` together. The deadline is `now + reclaimMs(n)`.

- `202` body: `{ "lookupStatus": "running", "lookupDeadlineAt": "<ISO>" }`.
- `200` `{ "lookupStatus": "idle" }` is unchanged. No deadline.
- `GET /api/captures` and `GET /api/captures/:id` include `lookupDeadlineAt`, an ISO string or `null`.
- `409` `LOOKUP_IN_PROGRESS` stays `{ error: { code, message } }`. The screen loads the deadline from the capture read.

A second press inside the deadline loses the claim. A press at or after `lookupDeadlineAt` reclaims. Reclaim does not delete previews.

A running row whose deadline is null (a claim from before this column) uses `lookupStartedAt + reclaimMs(10)` on the server and on the screen. That is the cap window, 400 seconds.

## What the preview holds

Written when the profile call accepts a token:

- `Ingredient.displayName` and the slug from that name
- `IngredientProfile.summary`, `originSummary`, `manufacturerUse`
- `IngredientFlag` rows for catalog codes only. A child code includes its parent when that parent is in the catalog. An empty list is still a preview
- `CaptureItem.ingredientId` points at that ingredient. `matchStatus` stays `unknown`

Not written yet: `IngredientAlias`, `Evidence`, `RegulatoryStatus`.

The breakdown already renders a linked ingredient. The next poll shows the display name, the one-line summary, the flag chips, and the dietary alert when a flag is enabled for this person. Evidence and regulatory lines are empty. Origin and manufacturer use are on the capture read and stay unrendered. **Not in encyclopedia** is the cell for an item whose `ingredient` is null. **Looking up ingredients…** stays up until `lookupStatus` is `finished`.

A profile element that is incomplete, or whose token was not sent, creates no preview. A display-name slug that already belongs to an ingredient **with an alias** leaves that token unknown and does not attach flags or citations to the existing row. A slug that belongs to a preview (no alias) links this capture item to that same ingredient, keeps the existing profile and flags, and sends the token on the claims call.

## Runner

Same claim, same `after()`, same citation address rules, same quote-from-the-page rule, same single redirect.

1. Link an unknown token whose normalized alias points at exactly one ingredient. Do not send it. An alias that points at more than one ingredient stays unknown and is not sent.
2. Split what remains. A token already linked to a preview (ingredient set, no alias on that ingredient) skips the profile call. A token with no ingredient goes to the profile call.
3. One profile completion for the tokens that need one. On HTTP 429, wait 10 seconds and retry that call once. The abort is `abortMs` of that call's token count. A second 429, an abort, or a body that is not the ingredients object writes no new previews. Tokens that already had a preview still go to the claims call.
4. Write each accepted profile token as a preview. Then one claims completion for every preview on this run that still has no evidence, including previews held from an earlier press. The user message is those tokens and their display names. Abort and 429 behave the same way, using the claims call's token count. A failed claims call leaves every preview in place and writes no alias.
5. Download the cited pages as today. When the evidence quote is on the page, promote that preview. When it is not, leave the preview. Regulatory is attached only when its own quote is on its page.

A later press, after `finished`, while unknown rows remain, claims again. It retries claims for held previews and runs the profile call only for unknown tokens that still have no ingredient. It does not replace a preview's summary or flags.

A crash reclaims the same way. Leftover previews stay.

## Screen

`lookupDeadlineAt` replaces the shared 90-second constant in `apps/web/components/analyze-panel.tsx`.

- The button is hidden while `lookupStatus` is `running` and `now < lookupDeadlineAt`.
- A `202` stores the deadline from that body and polls.
- A `409` hides the button without a toast and polls. The detail GET supplies the deadline. Until that GET returns, the button stays hidden. The screen does not add 90 seconds to the request time.
- Polling stops at `finished`, at the deadline, on capture change, and on unmount.
- A local timer restores the button at the deadline so a dead claim can be pressed again.
- After finish, a held preview still shows its name, summary, flags, and alert, with status `unknown` and empty citations. The button returns because that item is unknown.

## What stays unchanged

- `POST /api/captures/:id/process` and alias matching on scan
- Label cleanup and the `LOOKUP_` / `LLM_` env names
- Citation URL refusal, one redirect, 10-second download, 1,000,000-byte cap, quote taken from the page
- Flag filtering against the catalog loaded for the run
- Queue discard loop, worker, Compose
- Error shape `{ error: { code, message } }`
- Other routes' `maxDuration`

## Spec sentences the implementation must change

In [`../capture/encyclopedia-lookup.md`](../capture/encyclopedia-lookup.md):

- One 45-second completion becomes the profile call and the claims call, each with `abortMs`.
- `maxDuration` 120 becomes 400. The 90-second reclaim becomes `lookupDeadlineAt`.
- "Evidence page does not name the ingredient → no ingredient row" becomes "the preview stays, the token stays `unknown`, no alias and no evidence."
- A download timeout, a refused evidence URL, and a failed claims call do the same: the preview stays.
- `202` gains `lookupDeadlineAt`. Capture reads gain `lookupDeadlineAt`.
- The screen section's 90-second window becomes the deadline from the response.
- A kept miss becomes a shared encyclopedia row only when the alias is written. A preview is not yet that row.
- Examples for slug collision distinguish a promoted ingredient (leave unknown) from a preview slug (link the existing preview).

## Build order

1. Domain budget function, migration `0005_lookup_deadline.sql`, claim stores the deadline, `202` and capture read return it, route `maxDuration` 400, screen uses the deadline. Tests for `reclaimMs` at 0, 1, 2, and 10 tokens, and for the `202` body.
2. Split the model seam into a profile completion and a claims completion. Write previews before downloads. Promote in one transaction. A missed evidence page leaves the preview. Tests that today expect "no ingredient row" expect a linked preview, `unknown`, no alias, and no evidence.
3. Second press retries claims for a held preview and does not call the profile model again for that token. A contradicted page on the retry still leaves the preview.
4. Update `docs/specs/capture/encyclopedia-lookup.md` in the same change as the code that makes it true.

## Out of scope

Replacing a preview's summary or flags on a later press. A new `matchStatus` value. Rendering origin and manufacturer use. Streaming one completion. One model call per ingredient. Automatic lookup after Analyze.
