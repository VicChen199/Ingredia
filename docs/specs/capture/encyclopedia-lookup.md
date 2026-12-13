---
type: feature
---
# Looking up an unknown label token stores an encyclopedia ingredient when its citation quote is on the page

## Why

A scan can leave a real ingredient `unknown` because the encyclopedia has no alias for it yet. The person who scanned the label can ask for that token to be looked up. When the citation's own words are on the page the model named, the ingredient becomes a shared encyclopedia row, and the next scan matches it through the alias.

## Where it lives

- `apps/web/app/api/captures/[id]/lookup/route.ts` — the HTTP endpoint. It claims the capture, schedules the lookup with `after()` in the web process, and returns `202` while that lookup runs. This route exports `maxDuration` of 400.
- `packages/domain/src/encyclopedia-lookup.ts` — the claim, the per-token budget, the alias link, the profile and claims checks, the citation-address check, the preference-flag catalog read, and the row writes. `normalize` stays in `packages/domain/src/process.ts`.
- `packages/services/src/encyclopedia-lookup.ts` — `completeEncyclopediaProfile`, `completeEncyclopediaClaims`, and `downloadCitationPage`. The route injects them. Domain does not import services.
- `packages/domain/src/capture-read.ts` — `lookupStatus`, `lookupStartedAt`, and `lookupDeadlineAt` on the capture read.
- `packages/db/prisma/schema.prisma`, `packages/db/prisma/migrations/0004_lookup_status.sql`, and `packages/db/prisma/migrations/0005_lookup_deadline.sql` — the lookup columns.
- `apps/web/components/analyze-panel.tsx` — the explicit lookup action, waiting text, and finished capture display.
- `apps/web/components/ingredient-sources.tsx` — evidence and regulatory entries in the ingredient breakdown.
- `tests/integration/encyclopedia-lookup.test.ts` — route and runner coverage on PGlite. `fetch` is stubbed.

## Behavior

`POST /api/captures/:id/lookup` looks up unknown tokens on one capture owned by the current user. There is no request body. Identity comes from `currentUserId()`. The capture is loaded by `id` and that user. The route does not enqueue a job.

A body that is non-empty after trimming returns `400` `LOOKUP_BODY_NOT_ALLOWED`. No session returns `401` `UNAUTHENTICATED`. A missing capture or another user's capture returns `404` `CAPTURE_NOT_FOUND`. A capture whose status is not `parsed` returns `409` `CAPTURE_NOT_PARSED` and the row stays as it was.

A parsed capture with no `unknown` items and no held preview returns `200` `{ "lookupStatus": "idle" }`. A held preview is `matched`, linked to an ingredient that has no alias and no evidence. The row is not changed and the model is not called. `ambiguous` items are not misses. A catalog match has an alias, so it is not a held preview.

Otherwise `claimEncyclopediaLookup` claims the capture with `updateMany`: status `parsed`, owned by the caller, and either `lookupStatus` is not `running`, or `lookupDeadlineAt` is at or before the claim time, or `lookupDeadlineAt` is null and `lookupStartedAt` is null or at least 400 seconds old. The count `n` is the unknown items whose normalized form has zero aliases, plus held previews. Items with one alias, and ambiguous aliases, are not counted. The claim sets `lookupStatus` to `running`, `lookupStartedAt` to the claim time, and `lookupDeadlineAt` to the claim time plus `reclaimMs(n)`. A lost claim returns `409` `LOOKUP_IN_PROGRESS`. A second press before `lookupDeadlineAt` returns the same `409`. A press after `finished`, when an unknown item or a held preview remains, claims again. A press at or after `lookupDeadlineAt` reclaims the row and does not delete previews.

`reclaimMs(0)` is 15 seconds. For `n >= 1`, `abortMs(n)` is `min(90 seconds, 45 seconds + 5 seconds × (n − 1))`, and `reclaimMs(n)` is two calls that each may spend `abortMs(n)`, a 10-second 429 wait, and `abortMs(n)` again, plus 20 seconds of citation slack. One token reclaims after 220 seconds. Ten or more tokens reclaim after 400 seconds.

This route exports `maxDuration` of 400 seconds, which is `reclaimMs` at the abort cap. A host that limits the invocation then gives `after()` time for that worst case. Other routes do not set `maxDuration`.

On a successful claim the route registers `after(() => runEncyclopediaLookup(captureId, userId, completeEncyclopediaProfile, completeEncyclopediaClaims, downloadCitationPage))` and returns `202` `{ "lookupStatus": "running", "lookupDeadlineAt": "<ISO>" }`. It does not return the capture and it does not call `getCapture`. The callback keeps running in the web process after the response. A thrown error inside that callback is logged. The route does not call `enqueue`. A token the profile call does not accept stays `unknown` with `ingredient: null`. `sourceQuote` is not in the detail body.

On every exit for a capture that user owns, including a thrown error, the runner sets `lookupStatus` to `finished`. A `userId` that does not own the capture writes nothing and does not change the owner's `lookupStatus`. A throw from the scheduled run does not change the `202` already returned. The next `GET /api/captures/:id` shows `finished`. An unexpected throw before that response returns `500` `LOOKUP_FAILED` with message `the lookup could not be started`. The claim is not reverted. The client does not see `CaptureReadError`.

A page HTTP 500, a download timeout, a refused URL, a page that does not name the ingredient, a failed claims call, and no lookup model URL are finished runs. The POST has already returned `202`. The next GET shows the capture. A token that received a profile stays linked to that preview, `matched`, with no alias and no evidence. A token the profile call did not accept stays `unknown` with `ingredient: null`.

The runner reloads the capture by `{ id: captureId, userId }`. If it is missing, it returns. It reloads `unknown` items and held previews.

1. An unknown token whose normalized alias points at exactly one ingredient is linked (`matched`, that id) and is not sent to the model. Linking that alias does not write `IngredientFlag` rows. If the alias points at more than one ingredient, the item stays `unknown` and is not sent.
2. If no tokens remain for the model, the run finishes.
3. If `LOOKUP_LLM_BASE_URL` and `LLM_BASE_URL` are both unset, the run finishes without a network call. Unlinked unknowns stay unknown.
4. Tokens that already point at a preview (an ingredient with no alias and no evidence) skip the profile call. One `POST {base}/chat/completions` is sent for the other remaining tokens. The request does not send `temperature`. The abort is `abortMs` of that call's token count. The prompt asks for the display name, origin, manufacturer use, one-line summary, and flags. It does not ask for citations. A non-empty `LOOKUP_` name overrides its shared pair for this call only: the base URL is `LOOKUP_LLM_BASE_URL` or else `LLM_BASE_URL`; the bearer token is `LOOKUP_OPENAI_API_KEY` or else `OPENAI_API_KEY` when one is set; the model is `LOOKUP_LLM_MODEL` or else `LLM_MODEL` or else `generate`. Blank values count as unset. Label cleanup does not read the `LOOKUP_` names. The web process reads them from `apps/web/.env.local`. Before that call, the run reads the current `PreferenceFlag` rows (`code`, `label`, `categoryScope`). The user message is JSON `{ tokens, catalog }`. `catalog` is those rows as `{ code, label }`, ordered by `code`. `categoryScope` is not sent. The system prompt does not list flag codes. It says `flags` is an array of code strings copied from that catalog, or an empty array when none apply, that a code is never invented, that a code containing a colon also includes the parent code (the part before the first colon) when that parent is in the catalog, and that an ingredient is still valid when `flags` is empty or omitted. Each accepted token is written as a preview: ingredient, profile, and flags, linked from the capture item, `matchStatus` `matched`, no alias, no evidence, no regulatory row. A display-name slug that already has an alias leaves that token `unknown` and does not attach to that row. A display-name slug that is a preview links this capture item to that ingredient and keeps its profile and flags.
5. On HTTP 429 the profile call waits 10 seconds and retries once. There is no wait before the first call. A second 429, an abort, or a body that is not the ingredients object writes no new previews. Held previews still continue. One claims `POST {base}/chat/completions` is then sent for every preview on this run that still has no evidence, including previews held from an earlier press. The user message is JSON `{ tokens: [{ token, displayName }] }`. It does not include the catalog. The abort is `abortMs` of that call's token count. The same 429 rule applies to the claims call. A failed claims call leaves every preview in place and writes no alias. The claims call does not rewrite flags.
6. Every allowed http(s) URL on the shaped proposals is downloaded at once. Each download has a 10-second timeout and a 1,000,000-byte cap. Any other scheme, a URL with credentials, `localhost`, a `.local` name, and a private, link-local, or metadata address is refused in domain before the download. A non-200 drops that citation, except a 301, 302, 303, 307, or 308 with a Location header. That Location is resolved against the requested URL and checked with the same address rules. One such redirect is followed. A second redirect is not followed. A refused redirect drops that citation. The download is not retried. A network failure inside `downloadCitationPage` returns `null`.
7. The model does not supply a quote. After tags are removed and whitespace is collapsed, the evidence quote is the first sentence that contains the label token or the display name, compared case-insensitively. The stored characters stay as they appear on the page. A sentence longer than 400 characters is cut to a window of at most 400 characters around that name, and that window stays a substring of the collapsed page. A page that cannot be used, or that does not name the ingredient, leaves the preview in place and writes no alias and no evidence. The regulatory quote is chosen the same way from the regulatory page. When that page cannot be used or does not name the ingredient, or `regulatory` is absent, promotion still writes the alias and the evidence, without a regulatory row. `sourceUrl` is the final page URL after the one redirect. The stored quote remains a case-sensitive substring of the collapsed page.

A flag decision does not drop a preview. When the profile is accepted, `flags` is filtered against the catalog loaded for this run. A code is kept only when, after trim, it equals a `code` in that catalog. Entries that are not strings, duplicates, and unknown codes are dropped. An unknown code does not create a `PreferenceFlag` row and does not add its parent. If a kept code contains a colon and the parent code (the part before the first colon) is in that same catalog, the parent is included even when the model omitted it. Omitted `flags`, an empty array, or a list that filters to nothing still stores the preview. A later claims call does not change those flags.

`completeEncyclopediaProfile` and `completeEncyclopediaClaims` each return the `ingredients` array, or `null`. The array is the JSON object in the chat completion message, not the HTTP envelope. Each element is checked on its own. A bad profile element drops that token. A bad claims element leaves that preview. `flags` is not part of the claims check. `regulatory` may be `null` or omitted. `profileSummary` is stored as `IngredientProfile.summary`.

The preview transaction writes:

- `Ingredient`. `displayName` comes from the profile reply. `slug` is the normalized display name with spaces turned into hyphens. A slug that already has an alias leaves that token `unknown` and does not attach citations or flags to that row. A slug with no alias links this capture item to that ingredient and keeps its profile and flags.
- `IngredientProfile`. `originSummary` is `plant`, `synthetic`, `animal`, `mineral`, or `mixed`. `manufacturerUse` and `summary` are non-empty after trim. An invalid profile drops the token.
- `IngredientFlag`, one row per kept code. `productCategory` is that flag's `categoryScope`, including null.
- `CaptureItem` for that `captureId` and `sortOrder`, and only while it is still `unknown` and unlinked: `ingredientId` is set and `matchStatus` becomes `matched`. If that update does not apply, the transaction rolls back.

The promotion transaction, only when the evidence quote is on the page, writes:

- `IngredientAlias`. The name is the label token, `nameType` is `common`, and `normalized` comes from `normalize` in `packages/domain`.
- `Evidence`. One row. `claimType` is `safety`, `function`, or `controversy`. `publishedOn` is null. `sourceQuote` is stored and is never selected by the read API. `strength` is set from the evidence publisher after trim and case-folding:
  - `strong` for an exact match of: U.S. Food and Drug Administration, FDA, European Food Safety Authority, EFSA, World Health Organization, WHO, European Medicines Agency, EMA, Health Canada, Codex Alimentarius Commission, JECFA
  - `moderate` when the publisher contains the whole word `journal`
  - `limited` otherwise
- `RegulatoryStatus`, only when its quote was on its page. `jurisdiction` matches `^[A-Z]{2,8}$`. `statusText`, `authority`, `sourceUrl`, and `sourceQuote` are non-empty. `asOfDate` is the UTC calendar date of the write.
- `CaptureItem` for that `captureId` and `sortOrder`, and only while it is `unknown` or already `matched` to that ingredient: `matched`. If that update does not apply, the transaction rolls back. The preview stays when promotion does not.

The model cannot add a token that was not on the capture. The lookup does not create `PreferenceFlag` rows, does not write `UserPreference`, and does not change flags on an ingredient that already exists.

Profile reply shape:

```json
{
  "ingredients": [
    {
      "token": "niacinamide",
      "displayName": "Niacinamide",
      "originSummary": "synthetic",
      "manufacturerUse": "skin conditioning",
      "profileSummary": "A form of vitamin B3 used in leave-on skin products.",
      "flags": []
    }
  ]
}
```

Claims reply shape:

```json
{
  "ingredients": [
    {
      "token": "niacinamide",
      "evidence": {
        "claimType": "function",
        "summary": "Used as a cosmetic skin-conditioning agent.",
        "publisher": "U.S. Food and Drug Administration",
        "url": "https://example.test/niacinamide"
      },
      "regulatory": {
        "jurisdiction": "US",
        "statusText": "Permitted as a cosmetic ingredient.",
        "authority": "U.S. Food and Drug Administration",
        "url": "https://example.test/niacinamide"
      }
    }
  ]
}
```

`regulatory` may be `null` or omitted. `flags` is an array of catalog code strings, an empty array, or omitted. An empty list still stores the preview.

### Screen

`lookupStatus`, `lookupStartedAt`, and `lookupDeadlineAt` are on `GET /api/captures` and `GET /api/captures/:id`. `lookupStatus` is `idle`, `running`, or `finished`. `lookupStartedAt` and `lookupDeadlineAt` are ISO strings, or `null` when a lookup has not been claimed. The lookup POST returns `{ "lookupStatus": "idle" }` or `{ "lookupStatus": "running", "lookupDeadlineAt" }`. It does not return the capture. A profile the model does not accept stays `unknown` with `ingredient: null`. A preview is `matched` with the ingredient linked, so the breakdown shows the display name, the one-line summary, and the flags while evidence and regulatory lines are empty. The status pill is `matched`. `hasAlias` on that ingredient is false until promotion writes the alias. Evidence and regulatory rows in the detail response follow [evidence and regulatory status](../encyclopedia/evidence-and-regulatory.md). `sourceQuote` stays internal.

Analyze remains one press followed by one detail fetch. It does not start a lookup. Once a parsed capture is loaded, **Look up unknown ingredients** appears if any item still needs a lookup and `lookupStatus` is `idle` or `finished`. An item needs a lookup when it is `unknown`, or when it is a held preview (`matched`, ingredient linked, `hasAlias` false, and evidence empty). A catalog match and an ambiguous item do not show the button. A held preview is `matched`, so the button returns after the run and a later press retries the claims call without replacing the summary or the flags. A `running` capture hides the button until `lookupDeadlineAt`. A running row whose deadline is null uses `lookupStartedAt` plus 400 seconds. A local timer restores the button at that deadline so the user can reclaim the lookup.

While the selected capture's lookup is in flight, the screen polls `GET /api/captures/:id` every 2 seconds. It polls when that capture is `running` and still before `lookupDeadlineAt`, and when that capture id is in the active poll set. The poll replaces the displayed capture when the id still matches. It stops when `lookupStatus` is `finished`, when the deadline has passed, when the selected capture changes, or when the panel unmounts. The stop condition is `finished`, not every item matched. Opening a running capture inside the deadline resumes polling and does not start a lookup. Selecting another capture, opening Favorites, and opening Preferences stay available during the lookup.

Pressing the button sends `POST /api/captures/:id/lookup` with no body and replaces the button with **Looking up ingredients…** while that POST is in flight, while `lookupStatus` is `running` before `lookupDeadlineAt`, or while that capture id is in the active poll set. A `202` marks the displayed capture `running` with the deadline from that body and starts polling. A preview that arrives on a later poll shows the name, the summary, and the flags while **Looking up ingredients…** is still up. New matches use the existing name, profile summary, and evidence display. Each regulatory entry displays one line with `jurisdiction`, `statusText`, and `authority` in API order. The authority is linked only when `sourceUrl` is http(s). `sourceQuote` is never rendered. A finished capture with a preview still shows that name, summary, and flags, with status `matched` and empty citations. **Not in encyclopedia** is the cell whose ingredient is null. The button returns while any item is `unknown` or a held preview.

A `200` `{ "lookupStatus": "idle" }` ends the wait and does not poll. A `409` `LOOKUP_IN_PROGRESS` hides the button without an error toast. The error body stays `{ error: { code, message } }`. The screen polls, and the detail GET supplies `lookupDeadlineAt`. Until that GET returns, the button stays hidden. Three failed detail reads in a row show the error "Could not refresh the lookup." and stop the poll. The button stays hidden until `lookupDeadlineAt`. `500` `LOOKUP_FAILED` displays the error without interpreting the body as a capture or loading it again. A later capture load reads the server's finished state. A detail response updates only its own capture if that capture is still displayed.

## Examples

| State / input | Behavior |
|---|---|
| Signed out | `401` `UNAUTHENTICATED`. |
| Another user's capture | `404` `CAPTURE_NOT_FOUND`. |
| Status is `uploaded` | `409` `CAPTURE_NOT_PARSED`. The row stays `uploaded`. `fetch` is not called. |
| Parsed, and every item is a catalog `matched` (it has an alias) or `ambiguous` | `200` `{ "lookupStatus": "idle" }`. The row stays `idle` and `lookupStartedAt` stays null. A held preview is not idle. |
| One `unknown` token, and the fetched evidence and regulatory pages each name the ingredient | `202` `{ "lookupStatus": "running", "lookupDeadlineAt" }`. The deadline is 220 seconds after `lookupStartedAt`. After the run, GET shows `lookupStatus` `finished` and the token `matched`. The body has no `sourceQuote`. The stored quote is the page sentence, not text from the model. |
| `lookupStatus` is `running` and `lookupDeadlineAt` is in the future | `409` `LOOKUP_IN_PROGRESS`. `fetch` is not called. |
| Non-empty body | `400` `LOOKUP_BODY_NOT_ALLOWED`. |
| `running` and `lookupDeadlineAt` is in the past | The claim succeeds. `202` includes a new `lookupDeadlineAt`. After the run, GET shows `lookupStatus` `finished`. |
| `finished`, and an unknown item or a held preview remains | Another lookup is claimed. `202` includes `lookupDeadlineAt`. A held preview skips the profile call. |
| The injected download throws | The POST returns `202`. The runner sets `lookupStatus` to `finished`. The route does not return `500`. |
| Evidence page does not name the ingredient | The preview stays. The token is `matched`. No alias and no evidence. |
| Regulatory page does not name the ingredient, or `regulatory` omitted | Evidence is stored. No regulatory row. |
| Evidence URL redirects once to an allowed page that names the ingredient | The token is `matched`. `sourceUrl` is the final URL. The quote is a sentence from that page. |
| Redirect target is a private address | That target is not fetched. The token is `matched`. No alias and no evidence. |
| The redirect target is itself a redirect | The second redirect is not followed. The token is `matched`. No alias and no evidence. |
| Publisher `FDA`, `Journal of Food Science`, `Trade Association` | Strength `strong`, `moderate`, `limited`. |
| One valid element and one invalid element | The valid token is stored. The invalid token stays `unknown`. |
| Message is not the ingredients object | No new rows. `lookupStatus` is `finished`. |
| First model response is 429, the retry is 200 | Rows are written after the one retry. |
| Both profile responses are 429 | No new previews. `lookupStatus` is `finished`. |
| `LOOKUP_LLM_BASE_URL` and `LLM_BASE_URL` both unset | `fetch` is not called. Unknowns stay unknown. `lookupStatus` is `finished`. |
| `LOOKUP_LLM_BASE_URL`, `LOOKUP_OPENAI_API_KEY`, and `LOOKUP_LLM_MODEL` set | The model call uses those three. The shared `LLM_` names stay unused for this call. |
| A `LOOKUP_` name blank, its `LLM_` pair set | That setting uses the shared value. |
| Evidence URL is a private address | That URL is not fetched. The preview is `matched`, with no alias and no evidence. |
| Page status 500, or the download times out | The preview is `matched`. The page is not downloaded again. No alias and no evidence. |
| Display-name slug already has an alias | The token stays `unknown` with `ingredient: null`. The existing row gains no citation and no flag. |
| Display-name slug is a preview | This capture item links to that ingredient. Its profile and flags stay as they were. |
| Normalized alias already points at one ingredient | The item is `matched` to that ingredient. The model is not called. That ingredient's flags stay as they were. |
| Reply `flags` include one catalog code and one unknown code | The ingredient is stored and the item is `matched`. Only the known code is linked. The unknown code is not a `PreferenceFlag`. |
| Reply `flags` is a child code whose parent is in the catalog | `IngredientFlag` rows exist for the child and the parent. `productCategory` is each flag's `categoryScope`. |
| `flags` omitted or `[]` | The ingredient is stored. Its flag list is empty. |
| The caller enabled the parent, and the reply includes only the child | The returned capture lists the parent with `enabledByUser` true and the child with `enabledByUser` false. |
| `userId` does not own the capture | No write. The owner's `lookupStatus` is unchanged. |
| A later capture is processed with the kept name | `processCapture` returns `matched` for that token. No second lookup. |
| Download function throws | The promise rejects. `lookupStatus` is `finished`. A preview written before the download stays, with no alias. |

## Verify

- `pnpm exec vitest run tests/integration/encyclopedia-lookup.test.ts tests/integration/capture-read.test.ts`
- `pnpm test`, `pnpm typecheck`, and `pnpm build`.
- With `pnpm dev` running, `POST /api/captures/<parsed-id>/lookup` with no body. A capture with no unknown items returns `{ "lookupStatus": "idle" }`. A capture with an unknown item returns `202` `{ "lookupStatus": "running", "lookupDeadlineAt" }` before the run finishes. An unsigned request returns `401`. A later GET of that capture returns `lookupStatus` `finished` when the run has exited.
- In a browser, analyze a label with a known and an unknown ingredient. Confirm one process POST and one detail GET, no automatic lookup, and **Not in encyclopedia** on the unknown row. Press the lookup button once with a stubbed completion: confirm **Looking up ingredients…**, switch to another capture or open Favorites, then return and confirm the finished breakdown. Confirm a preview shows status matched, `hasAlias` false, and the lookup button returns while its citation is missing. Confirm dropped tokens stay unknown. Confirm no lookup button when every row is a catalog match or ambiguous.
- Open a capture whose detail already says `running`: confirm polling and no automatic lookup, and that the button returns when `lookupDeadlineAt` has passed. Confirm `409` hides the button without a failure toast, `200` idle does not poll, and `500` displays its error without replacing the capture.

## Constraints & decisions

- The lookup continues with `after()` in the web process. It does not use the jobs queue, and it does not add a worker handler. [ADR-0014](../../adr/0014-llm-label-cleanup.md) still governs label cleanup only. A crash or deploy while a lookup is running leaves `lookupStatus` at `running` until `lookupDeadlineAt`; the next press reclaims it and leaves previews in place.
- This route exports `maxDuration` of 400. Other routes keep the platform default.
- `POST /api/captures/:id/process` is unchanged. It does not start this lookup.
- `ambiguous` items are not sent to the model.
- A kept miss becomes a global encyclopedia ingredient when the alias is written. The next scan matches it through the alias. A preview has no alias, so another scan does not match it.
- No new npm dependency. Shape checks are plain TypeScript.
- A citation is stored only when its quote is copied from the fetched page and is a substring of that page. One redirect is followed when its target passes the address check. A second redirect is not followed. A failed page download is not retried. A later press starts a new lookup, including a new model call.
- The address check reads the URL host. It does not resolve DNS.
- There is no settings screen and no model key in Postgres. The shared model names and the `LOOKUP_` overrides stay server-only and are not prefixed with `NEXT_PUBLIC_`. Label cleanup keeps reading `LLM_BASE_URL`, `OPENAI_API_KEY`, and `LLM_MODEL`.
- Flag codes come from the `PreferenceFlag` rows read for that run. The prompt does not hardcode them. A new ingredient may gain `IngredientFlag` rows. An existing ingredient's flags stay as they were. `UserPreference` is not written.

## Out of scope

Automatic lookup after Analyze. WebSockets and server-sent events. A separate worker container, a queue message, and `enqueue`. Capture read owns the GET fields. Label cleanup owns the ingredient-list model call. Seeding `PreferenceFlag` and enabling or disabling a user's preferences are unchanged.
