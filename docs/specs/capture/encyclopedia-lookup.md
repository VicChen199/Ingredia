---
type: feature
---
# Unknown label tokens can be looked up and stored as cited encyclopedia rows

## Why

A scan that does not match an alias leaves the token `unknown`. A second action can ask for a cited encyclopedia row for those misses, then the next scan matches the alias without another lookup.

## Where it lives

- `POST /api/captures/:id/lookup` — `apps/web/app/api/captures/[id]/lookup/route.ts`. Claims the capture and enqueues one job.
- `packages/domain/src/encyclopedia-lookup.ts` — the claim and the revert. The worker does not import this package ([ADR-0009](../../adr/0009-domain-web-only.md)).
- `packages/domain/src/capture-read.ts` — `lookupStatus` on capture reads.
- `apps/web/components/analyze-panel.tsx` — lookup button, detail polling, and regulatory lines.
- `apps/worker/src/encyclopedia-lookup.ts` — `runEncyclopediaLookup`. The queue loop in `apps/worker/src/index.ts` calls it for `encyclopedia-lookup` before discarding other message types.
- `packages/db/src/normalize.ts` — the alias key shared with capture matching. Domain re-exports it.
- `packages/db/prisma/schema.prisma` and `packages/db/prisma/migrations/0004_lookup_status.sql` — `lookup_status` and `lookup_started_at` on Capture.
- `packages/services/src/queue.ts` — `enqueue`.
- `tests/integration/encyclopedia-lookup.test.ts` — route and job tests on PGlite. `enqueue` and `fetch` are stubbed.

## Behavior

`POST /api/captures/:id/lookup` takes no body. Identity is `currentUserId()`. The capture is loaded by `{ id, userId }`. A non-empty body, after trimming, is `400` `LOOKUP_BODY_NOT_ALLOWED` and changes nothing.

- `401` `UNAUTHENTICATED` — no session.
- `404` `CAPTURE_NOT_FOUND` — missing or another user's capture.
- `409` `CAPTURE_NOT_PARSED` — status is not `parsed`.
- `409` `LOOKUP_IN_PROGRESS` — `lookupStatus` is `running` and `lookupStartedAt` is less than 3 minutes ago.
- `200` `{ "lookupStatus": "idle" }` — parsed, and no `unknown` items. Does not enqueue and does not change the row. `ambiguous` items are not misses.
- `202` `{ "lookupStatus": "running" }` — the claim succeeded and one message was enqueued.
- `500` `LOOKUP_FAILED` — `enqueue` threw. The claim is reverted to the previous `lookupStatus` and `lookupStartedAt`.

The claim is `updateMany` where the capture is `parsed`, owned by the caller, and either not `running` or `lookupStartedAt` is null or at least 3 minutes old. It sets `lookupStatus` to `running` and `lookupStartedAt` to the claim time. The message is `enqueue("encyclopedia-lookup", { captureId, userId })`. The queue message is `{ type: "encyclopedia-lookup", captureId, userId }` and carries no tokens. A second press inside the 3-minute window returns `409`. A press after `finished`, when unknowns remain, starts another job. A press after a running job at least 3 minutes old reclaims it. A lost race on the claim returns `409` `LOOKUP_IN_PROGRESS`.

`GET /api/captures` and `GET /api/captures/:id` include `lookupStatus`: `idle`, `running`, or `finished`. No other read field changes. `sourceQuote` stays internal. Evidence and `regulatoryStatuses` stay the arrays in [evidence and regulatory status](../encyclopedia/evidence-and-regulatory.md). The screen stops when a detail GET returns `lookupStatus: "finished"`. It does not wait for every unknown row to become a match. Dropped proposals stay `unknown` with `ingredient: null`.

`runEncyclopediaLookup(captureId, userId)` runs the job. On every exit, including a thrown error, it sets that owner's `lookupStatus` to `finished`. The queue loop still deletes the message after `handle` returns, so the handler does not leave the capture `running`. A `userId` that does not own the capture writes nothing.

1. Load the capture by `{ id: captureId, userId }`. If it is missing, return. Reload `unknown` items.
2. If an unknown token's normalized alias points at exactly one ingredient, link that item (`matched`, that id) and do not send it to the model. If it points at more than one, leave it `unknown` and do not send it.
3. If no unknown tokens remain for the model, finish.
4. If `LLM_BASE_URL` is unset, finish without a network call. Unknowns that were not linked stay unknown.
5. One `POST {LLM_BASE_URL}/chat/completions` for the remaining tokens, model `LLM_MODEL` or `generate`, `temperature: 0`, 20-second timeout, bearer `OPENAI_API_KEY` when set. Same env names as label cleanup. The worker sees them only in the worker process environment. `apps/web/.env.local` does not apply. [environment](../environment.md) says to export the three variables in the shell before `pnpm dev`.
6. On `429`, wait 10 seconds and retry that call once. There is no wait before the first call. A second `429`, a timeout, or a body that is not the object below finishes the job with no new rows.
7. Download every allowed http(s) URL on the shaped proposals at once. Each download has a 10-second timeout and a 1,000,000-byte cap. Refuse any other scheme, a URL with credentials, `localhost`, `.local`, and private, link-local, and metadata addresses (`metadata.google.internal`, loopback, and the usual private ranges). The check is on the URL host as written. A non-200 drops that citation. Redirects are not followed. Do not retry the download.
8. Keep a proposal only when the evidence quote is a case-sensitive substring of the page text after tags are removed and whitespace is collapsed. The quote is collapsed the same way before the check. If the evidence quote is missing, or its page cannot be used, write nothing for that token. If the evidence quote is present and the regulatory quote is missing, the regulatory object is absent, or the regulatory quote is not on its page, write the ingredient without a regulatory row.

One transaction per kept token:

- `Ingredient`: `displayName` from the reply. `slug` is the normalized display name with spaces turned into hyphens. A slug conflict leaves that token `unknown` and does not attach citations to the existing row.
- `IngredientAlias`: the label token, `nameType` `common`, `normalized` from the shared function.
- `IngredientProfile`: `originSummary` is `plant`, `synthetic`, `animal`, `mineral`, or `mixed`. `manufacturerUse` and `summary` are non-empty after trim. An invalid profile drops the token.
- `Evidence`: one row. `claimType` is `safety`, `function`, or `controversy`. `publishedOn` is null. `sourceQuote` is stored and never selected by the read API. `strength` is set in code from the evidence publisher, after trim and case-folding:
  - `strong` for an exact match of: U.S. Food and Drug Administration, FDA, European Food Safety Authority, EFSA, World Health Organization, WHO, European Medicines Agency, EMA, Health Canada, Codex Alimentarius Commission, JECFA
  - `moderate` when the publisher contains the whole word `Journal`
  - `limited` otherwise
- `RegulatoryStatus`, only when its quote was on its page: `jurisdiction` matching `^[A-Z]{2,8}$`, non-empty `statusText`, `authority`, `sourceUrl`, and `sourceQuote`. `asOfDate` is the UTC calendar date of the write. A regulatory object that fails these checks is omitted; the ingredient and evidence are still written when the evidence quote holds.
- `CaptureItem` for that `captureId` and `sortOrder`, and only while it is still `unknown`: set `matched` and `ingredientId`. If that update does not apply, the transaction rolls back.

No preference flags. The model cannot add a token that was not on the capture. Each array element is checked on its own. A bad element drops that token. A body that is not the object below drops every token. The object is the JSON in the chat completion message, not the HTTP envelope.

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

`regulatory` may be `null` or omitted. `profileSummary` is stored as `IngredientProfile.summary`.

`POST /api/captures/:id/process` is unchanged. It still returns the breakdown and does not enqueue this job. After a kept row, a later process of the same label token matches through the new alias.

### Screen

After a parsed capture loads, if any item is `unknown` and `lookupStatus` is `idle` or `finished`, the Analyze screen shows one button: `Look up unknown ingredients`. The button is hidden when every item is `matched` or `ambiguous`, and while `lookupStatus` is `running` inside the 3-minute window.

The button sends `POST /api/captures/:id/lookup` with no body. `202` replaces the button with `Looking up ingredients…` and calls `GET /api/captures/:id` every 3 seconds. `409` `LOOKUP_IN_PROGRESS` shows the same waiting text and polls. Opening a capture whose GET already says `running` starts that poll without another press. The poll stops when `lookupStatus` is `finished`, or the GET returns `401` or `404`. A `finished` capture with remaining `unknown` rows shows those rows as `Not in encyclopedia` and shows the button again. If the poll is still `running` after 3 minutes, the button is shown again so the reclaim POST can run. On `finished`, the screen redraws from that GET. Newly matched rows use the existing name, profile summary, and Sources block, plus one line per regulatory entry: `jurisdiction`, `statusText`, and `authority` linked when `sourceUrl` is http(s), in API order, without `sourceQuote`. `200` with `lookupStatus: "idle"` does not poll. Analyze itself stays one press and one detail fetch. It does not start the lookup and does not poll.

The three-minute reclaim window starts when the screen first observes `running`, or receives
`202` or `LOOKUP_IN_PROGRESS` from a lookup press. Capture reads omit `lookupStartedAt`, so
opening an already-running capture starts a fresh observation window. Polls continue after
the reclaim button appears. Changing captures or leaving the screen cancels polling and
ignores stale responses; background refetches keep the current breakdown visible. A transient
GET failure displays an error and polling continues. A terminal 401 or 404 clears the result.

## Examples

| State / input | Behavior |
|---|---|
| Signed out | `401` `UNAUTHENTICATED`. |
| Another user's capture | `404` `CAPTURE_NOT_FOUND`. |
| Status `uploaded` | `409` `CAPTURE_NOT_PARSED`. No enqueue. |
| Parsed, every item `matched` | `200` `{ "lookupStatus": "idle" }`. No enqueue. Row unchanged. |
| Parsed, one `unknown` and one `ambiguous` | `202` `{ "lookupStatus": "running" }`. One message `{ type, captureId, userId }` and no token list. |
| Second POST inside 3 minutes | `409` `LOOKUP_IN_PROGRESS`. |
| Non-empty body | `400` `LOOKUP_BODY_NOT_ALLOWED`. |
| Detail GET after a claim | `lookupStatus: "running"`. A capture that never started a lookup is `idle`. |
| Evidence quote and regulatory quote both on the page | One ingredient, alias, profile, evidence, and regulatory row. The item is `matched`. `getCapture` has the profile, evidence, and regulatory status, and no `sourceQuote`. |
| Evidence quote absent | No ingredient. Item stays `unknown`. `lookupStatus` is `finished`. |
| Evidence quote present, regulatory quote absent or `regulatory` omitted | Ingredient and evidence exist. `regulatoryStatuses` is `[]`. |
| Publisher `FDA` / `Journal of Food Science` / `Trade Association` | Strength `strong` / `moderate` / `limited`. |
| One of two ingredient objects fails the shape | The valid one is kept. The other stays `unknown`. |
| Body is not the object above | No inserts. `lookupStatus` `finished`. |
| First model response `429`, second response valid and quoted | One retry. Rows written. |
| Two `429`s | No rows. `lookupStatus` `finished`. |
| `LLM_BASE_URL` unset | No `fetch`. Unknowns remain. `lookupStatus` `finished`. |
| URL `http://127.0.0.1/secret` | No fetch to that host. Token stays `unknown`. |
| Page returns `500`, or the download times out | Token stays `unknown`. No second download. |
| Alias already points at one ingredient, and it is the only unknown | Item links to it. No second ingredient. No model call. |
| Message `userId` does not own the capture | No writes. |
| After a kept row, `processCapture` tokenizes that name | `matched`. Process does not enqueue a lookup. |

## Verify

- `pnpm exec vitest run tests/integration/encyclopedia-lookup.test.ts` and `tests/integration/capture-read.test.ts`.
- `pnpm test`, `pnpm typecheck`, and `pnpm build`.
- Tests never call Classroom or the network. `fetch` and `enqueue` are stubbed.
- With the worker running, analyze a label with one known ingredient and one unknown. Without
  another press, the unknown remains `Not in encyclopedia` and no lookup is started. Press
  `Look up unknown ingredients` once: the waiting text appears, then a stubbed or already-known
  completion redraws the match, profile, sources, and regulatory line. A dropped token stays
  `Not in encyclopedia` and the button returns. A label with no unknowns never shows the button.
- Open a running capture: it polls without a press. Confirm `LOOKUP_IN_PROGRESS` also waits
  without an error, `finished` stops the poll, 401/404 stop and clear the result, and three
  minutes still running restores the reclaim button. Switching captures cancels the old poll.

## Constraints & decisions

- The job uses the existing `enqueue` seam. The worker keeps using Prisma from `@project/db` and does not import `@project/domain`.
- Alias normalization lives in `packages/db` so the worker and the matcher share it.
- A kept miss becomes a global encyclopedia ingredient. The next scan matches it through the alias.
- `ambiguous` items are not sent to the model.
- No new npm dependency. Shape checks are plain TypeScript.
- This model call is a separate seam from label cleanup. [ADR-0014](../../adr/0014-llm-label-cleanup.md) still governs label cleanup only. Unset `LLM_BASE_URL` skips the network call.
- A page download is one attempt. A timeout, a dropped connection, an HTTP status other than 200, or a quote that is not on the page drops that citation. The worker does not retry the download, and the queue message is deleted. A later press starts a new job, including a new model call.
- The host check does not resolve DNS. A public name that points at a private address is outside this check.
- The model may propose a citation. A row is stored only when the quote is on the fetched page.
- `strong` beats `moderate`. `FDA Journal` is `moderate` because it is not an exact strong publisher and it contains the word `Journal`.

## Out of scope

Label cleanup, `POST /api/captures/:id/process`, preference flags, and editing an applied migration are unchanged. The screen uses the existing lookup route and worker without changing their write rules. No component-test harness is added.
