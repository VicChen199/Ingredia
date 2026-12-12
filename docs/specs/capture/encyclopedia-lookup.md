---
type: feature
---
# Looking up an unknown label token stores an encyclopedia ingredient when its citation quote is on the page

## Why

A scan can leave a real ingredient `unknown` because the encyclopedia has no alias for it yet. The person who scanned the label can ask for that token to be looked up. When the citation's own words are on the page the model named, the ingredient becomes a shared encyclopedia row, and the next scan matches it through the alias.

## Where it lives

- `apps/web/app/api/captures/[id]/lookup/route.ts` — the HTTP endpoint. It claims the capture, runs the lookup, and returns the finished capture.
- `packages/domain/src/encyclopedia-lookup.ts` — the claim, the alias link, the reply checks, the citation-address check, and the row writes. `normalize` stays in `packages/domain/src/process.ts`.
- `packages/services/src/encyclopedia-lookup.ts` — `completeEncyclopediaLookup` and `downloadCitationPage`. The route injects them. Domain does not import services.
- `packages/domain/src/capture-read.ts` — `lookupStatus` and `lookupStartedAt` on the capture read.
- `packages/db/prisma/schema.prisma` and `packages/db/prisma/migrations/0004_lookup_status.sql` — the lookup columns.
- `tests/integration/encyclopedia-lookup.test.ts` — route and runner coverage on PGlite. `fetch` is stubbed.

## Behavior

`POST /api/captures/:id/lookup` looks up unknown tokens on one capture owned by the current user. There is no request body. Identity comes from `currentUserId()`. The capture is loaded by `id` and that user. The route does not enqueue a job.

A body that is non-empty after trimming returns `400` `LOOKUP_BODY_NOT_ALLOWED`. No session returns `401` `UNAUTHENTICATED`. A missing capture or another user's capture returns `404` `CAPTURE_NOT_FOUND`. A capture whose status is not `parsed` returns `409` `CAPTURE_NOT_PARSED` and the row stays as it was.

A parsed capture with no `unknown` items returns `200` `{ "lookupStatus": "idle" }`. The row is not changed and the model is not called. `ambiguous` items are not misses.

Otherwise `claimEncyclopediaLookup` claims the capture with `updateMany`: status `parsed`, owned by the caller, and either `lookupStatus` is not `running` or `lookupStartedAt` is at least 3 minutes old. The claim sets `lookupStatus` to `running` and `lookupStartedAt` to the claim time. A lost claim returns `409` `LOOKUP_IN_PROGRESS`. A second press while that timestamp is less than 3 minutes old returns the same `409`. A press after `finished`, when unknown items remain, claims again. A press while `running` and the timestamp is at least 3 minutes old reclaims the row.

The route then calls `runEncyclopediaLookup(captureId, userId, completeEncyclopediaLookup, downloadCitationPage)` and returns `getCapture` at `200`. The body is the capture object from [capture read](read.md), including `lookupStatus` and `lookupStartedAt`. `lookupStatus` is `finished`. Dropped tokens stay `unknown` with `ingredient: null`. `sourceQuote` is not in the body.

On every exit for a capture that user owns, including a thrown error, the runner sets `lookupStatus` to `finished`. A `userId` that does not own the capture writes nothing and does not change the owner's `lookupStatus`. A throw that escapes the runner, and a throw from `getCapture` after the finish write, both return `500` `LOOKUP_FAILED` with message `the lookup could not be finished`. The claim is not reverted. The client does not see `CaptureReadError`.

A page HTTP 500, a download timeout, a refused URL, a missing quote, and an unset `LLM_BASE_URL` are finished runs: `200` and the capture, with those tokens still `unknown`.

The runner reloads the capture by `{ id: captureId, userId }`. If it is missing, it returns. It reloads `unknown` items.

1. An unknown token whose normalized alias points at exactly one ingredient is linked (`matched`, that id) and is not sent to the model. If the alias points at more than one ingredient, the item stays `unknown` and is not sent.
2. If no unknown tokens remain for the model, the run finishes.
3. If `LLM_BASE_URL` is unset, the run finishes without a network call. Unlinked unknowns stay unknown.
4. One `POST {LLM_BASE_URL}/chat/completions` is sent for the remaining tokens. The model is `LLM_MODEL` or `generate`, `temperature` is `0`, the timeout is 20 seconds, and `OPENAI_API_KEY` is sent as a bearer token when it is set. The same names are used by label cleanup. The web process reads them from `apps/web/.env.local`.
5. On HTTP 429 the call waits 10 seconds and retries once. There is no wait before the first call. A second 429, a timeout, or a body that is not the ingredients object finishes with no new rows.
6. Every allowed http(s) URL on the shaped proposals is downloaded at once. Each download has a 10-second timeout and a 1,000,000-byte cap. Any other scheme, a URL with credentials, `localhost`, a `.local` name, and a private, link-local, or metadata address is refused in domain before the download. A non-200 drops that citation. Redirects are not followed. The download is not retried. A network failure inside `downloadCitationPage` returns `null`.
7. A proposal is kept only when the evidence quote is a case-sensitive substring of the page text after tags are removed and whitespace is collapsed. The quote is collapsed the same way. A missing evidence quote, or a page that cannot be used, writes nothing for that token. When the evidence quote is on the page and the regulatory quote is missing, the regulatory object is absent, or the regulatory quote is not on its page, the ingredient is written without a regulatory row.

`completeEncyclopediaLookup` returns the `ingredients` array, or `null`. The array is the JSON object in the chat completion message, not the HTTP envelope. Each element is checked on its own. A bad element drops that token. `regulatory` may be `null` or omitted. `profileSummary` is stored as `IngredientProfile.summary`.

One transaction per kept token writes:

- `Ingredient`. `displayName` comes from the reply. `slug` is the normalized display name with spaces turned into hyphens. A slug that already exists leaves that token `unknown` and does not attach citations to the existing row.
- `IngredientAlias`. The name is the label token, `nameType` is `common`, and `normalized` comes from `normalize` in `packages/domain`.
- `IngredientProfile`. `originSummary` is `plant`, `synthetic`, `animal`, `mineral`, or `mixed`. `manufacturerUse` and `summary` are non-empty after trim. An invalid profile drops the token.
- `Evidence`. One row. `claimType` is `safety`, `function`, or `controversy`. `publishedOn` is null. `sourceQuote` is stored and is never selected by the read API. `strength` is set from the evidence publisher after trim and case-folding:
  - `strong` for an exact match of: U.S. Food and Drug Administration, FDA, European Food Safety Authority, EFSA, World Health Organization, WHO, European Medicines Agency, EMA, Health Canada, Codex Alimentarius Commission, JECFA
  - `moderate` when the publisher contains the whole word `journal`
  - `limited` otherwise
- `RegulatoryStatus`, only when its quote was on its page. `jurisdiction` matches `^[A-Z]{2,8}$`. `statusText`, `authority`, `sourceUrl`, and `sourceQuote` are non-empty. `asOfDate` is the UTC calendar date of the write.
- `CaptureItem` for that `captureId` and `sortOrder`, and only while it is still `unknown`: `matched` and the new `ingredientId`. If that update does not apply, the transaction rolls back.

No preference flags are written. The model cannot add a token that was not on the capture.

Reply shape:

```json
{
  "ingredients": [
    {
      "token": "niacinamide",
      "displayName": "Niacinamide",
      "originSummary": "synthetic",
      "manufacturerUse": "skin conditioning",
      "profileSummary": "A form of vitamin B3 used in leave-on skin products.",
      "evidence": {
        "claimType": "function",
        "summary": "Used as a cosmetic skin-conditioning agent.",
        "publisher": "U.S. Food and Drug Administration",
        "url": "https://example.test/niacinamide",
        "quote": "niacinamide is used as a skin-conditioning agent"
      },
      "regulatory": {
        "jurisdiction": "US",
        "statusText": "Permitted as a cosmetic ingredient.",
        "authority": "U.S. Food and Drug Administration",
        "url": "https://example.test/niacinamide",
        "quote": "niacinamide is used as a skin-conditioning agent"
      }
    }
  ]
}
```

`regulatory` may be `null` or omitted.

### Screen

`lookupStatus` and `lookupStartedAt` are on `GET /api/captures`, `GET /api/captures/:id`, and the finished lookup `200`. `lookupStatus` is `idle`, `running`, or `finished`. `lookupStartedAt` is an ISO string, or `null` when a lookup has not been claimed. The screen uses both to decide whether to show the lookup button. It does not poll. A dropped proposal stays `unknown` with `ingredient: null`. Evidence and regulatory rows in the response follow [evidence and regulatory status](../encyclopedia/evidence-and-regulatory.md). `sourceQuote` stays internal.

## Examples

| State / input | Behavior |
|---|---|
| Signed out | `401` `UNAUTHENTICATED`. |
| Another user's capture | `404` `CAPTURE_NOT_FOUND`. |
| Status is `uploaded` | `409` `CAPTURE_NOT_PARSED`. The row stays `uploaded`. `fetch` is not called. |
| Parsed, and every item is `matched` or `ambiguous` | `200` `{ "lookupStatus": "idle" }`. The row stays `idle` and `lookupStartedAt` stays null. |
| One `unknown` token, and the evidence and regulatory quotes are on the fetched page | `200` and the capture. `lookupStatus` is `finished`. The token is `matched`. The body has no `sourceQuote`. |
| `lookupStatus` is `running` and `lookupStartedAt` is less than 3 minutes ago | `409` `LOOKUP_IN_PROGRESS`. `fetch` is not called. |
| Non-empty body | `400` `LOOKUP_BODY_NOT_ALLOWED`. |
| `running` and `lookupStartedAt` is older than 3 minutes | The claim succeeds. `200` and `lookupStatus` `finished`. |
| `finished`, and an unknown item remains | Another lookup runs. `200` and the finished capture. |
| The injected download throws | The runner sets `lookupStatus` to `finished`, then the route returns `500` `LOOKUP_FAILED`. |
| Evidence quote missing | No ingredient row. The token stays `unknown`. |
| Regulatory quote not on the page, or `regulatory` omitted | Evidence is stored. No regulatory row. |
| Publisher `FDA`, `Journal of Food Science`, `Trade Association` | Strength `strong`, `moderate`, `limited`. |
| One valid element and one invalid element | The valid token is stored. The invalid token stays `unknown`. |
| Message is not the ingredients object | No new rows. `lookupStatus` is `finished`. |
| First model response is 429, the retry is 200 | Rows are written after the one retry. |
| Both model responses are 429 | No new rows. `lookupStatus` is `finished`. |
| `LLM_BASE_URL` unset | `fetch` is not called. Unknowns stay unknown. `lookupStatus` is `finished`. |
| Evidence URL is a private address | That URL is not fetched. The token stays `unknown`. |
| Page status 500, or the download times out | The token stays `unknown`. The page is not downloaded again. |
| Display-name slug already exists | The token stays `unknown`. The existing row gains no citation. |
| Normalized alias already points at one ingredient | The item is `matched` to that ingredient. The model is not called. |
| `userId` does not own the capture | No write. The owner's `lookupStatus` is unchanged. |
| A later capture is processed with the kept name | `processCapture` returns `matched` for that token. No second lookup. |
| Download function throws | The promise rejects. `lookupStatus` is `finished`. |

## Verify

- `pnpm exec vitest run tests/integration/encyclopedia-lookup.test.ts tests/integration/capture-read.test.ts`
- `pnpm test`, `pnpm typecheck`, and `pnpm build`.
- With `pnpm dev` running, `POST /api/captures/<parsed-id>/lookup` with no body. A capture with no unknown items returns `{ "lookupStatus": "idle" }`. A capture with an unknown item returns the capture when the lookup finishes, with `lookupStatus` `finished`. An unsigned request returns `401`.

## Constraints & decisions

- The lookup runs inside the web request, the same way label cleanup does. It does not use the queue, and it does not add a worker handler. [ADR-0014](../../adr/0014-llm-label-cleanup.md) still governs label cleanup only.
- `POST /api/captures/:id/process` is unchanged. It does not start this lookup.
- `ambiguous` items are not sent to the model.
- A kept miss becomes a global encyclopedia ingredient. The next scan matches it through the alias.
- No new npm dependency. Shape checks are plain TypeScript.
- A citation is stored only when its quote is on the fetched page. A page download is one attempt. A later press starts a new lookup, including a new model call.
- The address check reads the URL host. It does not resolve DNS.
- There is no settings screen and no model key in Postgres. The three model names stay server-only and are not prefixed with `NEXT_PUBLIC_`.

## Out of scope

The Analyze button, its waiting text, and the regulatory line in the breakdown. Capture read owns the response fields this route returns. Label cleanup owns the ingredient-list model call. The queue and the worker are unchanged.
