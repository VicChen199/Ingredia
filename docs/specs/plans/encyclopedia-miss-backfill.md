# Encyclopedia miss backfill

**Status: not implemented.** The scan already matches label tokens to encyclopedia aliases. This plan is the follow-up for tokens that stay `unknown`. A second button starts one background job for those misses. The page refetches the capture until the job finishes.

Build component 1 on its own. Component 2 starts only after that API behaves as written here.

```mermaid
sequenceDiagram
  participant Analyze
  participant LookupRoute as POST_lookup
  participant Queue
  participant Worker
  participant Read as GET_capture

  Analyze->>LookupRoute: press Look up unknown ingredients
  LookupRoute->>Queue: encyclopedia-lookup
  LookupRoute-->>Analyze: 202 lookupStatus running
  loop every 3s until finished
    Analyze->>Read: GET /api/captures/:id
    Read-->>Analyze: lookupStatus and items
  end
  Worker->>Worker: one generate call, then page downloads
  Worker->>Read: rows linked, lookupStatus finished
```

## Decisions

- The job runs in the existing worker via `enqueue` in [`packages/services/src/queue.ts`](../../../packages/services/src/queue.ts). [`apps/worker/src/index.ts`](../../../apps/worker/src/index.ts) currently discards every message. The worker keeps using Prisma from `@project/db` and does not import `@project/domain` ([ADR-0009](../../adr/0009-domain-web-only.md)).
- `POST /api/captures/:id/process` is unchanged. It still returns the breakdown and does not enqueue this job.
- Alias normalization moves from [`packages/domain/src/process.ts`](../../../packages/domain/src/process.ts) to `packages/db` so the worker and the matcher share one function. Domain re-exports it.
- A kept miss becomes a global encyclopedia ingredient. The next scan matches it through the alias, with no second lookup.
- `ambiguous` items are not misses. They are not sent to the model.
- No new npm dependency. Shape checks are plain TypeScript, same as label cleanup.
- The model may propose a citation. A row is stored only when the quote is on the fetched page. This is a new seam. [ADR-0014](../../adr/0014-llm-label-cleanup.md) still governs label cleanup only.
- A page download is one attempt. A timeout, a dropped connection, an HTTP 500, or a quote that is not on the page drops that ingredient. The worker does not retry the download, and the queue message is deleted. A later press of the button starts a new job, including a new Classroom call.

## Component 1 — Backend

### Schema

Append migration `packages/db/prisma/migrations/0004_lookup_status.sql`. Do not edit `0003`.

On `Capture`:

- `lookup_status`: `idle` | `running` | `finished`, default `idle`
- `lookup_started_at`: nullable timestamp

Existing captures read as `idle`.

### Route the screen will call

`POST /api/captures/:id/lookup` in `apps/web/app/api/captures/[id]/lookup/route.ts`.

No request body. A non-empty body is `400` `LOOKUP_BODY_NOT_ALLOWED`. The server loads the capture's current `unknown` tokens itself.

Auth matches [`apps/web/app/api/captures/[id]/process/route.ts`](../../../apps/web/app/api/captures/[id]/process/route.ts): `currentUserId()`, and the capture lookup is `{ id, userId }`.

Responses, all errors `{ error: { code, message } }`:

- `401` `UNAUTHENTICATED` — no session
- `404` `CAPTURE_NOT_FOUND` — missing or another user's capture
- `409` `CAPTURE_NOT_PARSED` — status is not `parsed`
- `409` `LOOKUP_IN_PROGRESS` — `running` and `lookupStartedAt` is less than 3 minutes ago
- `200` `{ "lookupStatus": "idle" }` — parsed, and no `unknown` items. Does not enqueue. Does not change the row.
- `202` `{ "lookupStatus": "running" }` — claim succeeded and one message was enqueued
- `500` `LOOKUP_FAILED` — enqueue threw; the claim is reverted

The claim is `updateMany` where the capture is `parsed`, owned by the caller, and either not `running` or `lookupStartedAt` is at least 3 minutes old. Then `enqueue("encyclopedia-lookup", { captureId, userId })`. The message carries no tokens.

A second press while a job is in the 3-minute window returns `409`. A press after `finished`, when unknowns remain, starts another job. A press after a crashed job older than 3 minutes reclaims it.

### Field the screen will poll

Add `lookupStatus` to the select in [`packages/domain/src/capture-read.ts`](../../../packages/domain/src/capture-read.ts). It appears on both `GET /api/captures` and `GET /api/captures/:id`. Values are `idle`, `running`, and `finished`.

No other read field changes. `sourceQuote` stays internal. Evidence and `regulatoryStatuses` stay the arrays already defined in [evidence and regulatory status](../encyclopedia/evidence-and-regulatory.md).

The screen stops when a detail GET returns `lookupStatus: "finished"`. It does not wait for every unknown row to become a match. Dropped proposals stay `unknown` with `ingredient: null`.

### Job

Handle `encyclopedia-lookup` in the worker before the discard log. Export `runEncyclopediaLookup(captureId, userId)` from `apps/worker/src/encyclopedia-lookup.ts` so tests can call it without the queue.

On every exit, including a thrown error, set `lookupStatus` to `finished`. The queue loop in [`apps/worker/src/index.ts`](../../../apps/worker/src/index.ts) still deletes the message after `handle` returns, so the handler must not leave the capture `running`.

Steps:

1. Load the capture by `{ id: captureId, userId }`. If it is missing, return. Reload `unknown` items from the database.
2. If an unknown token's normalized alias now points at exactly one ingredient, link that item (`matched`, that id) and do not send it to the model. If it points at more than one, leave it `unknown`.
3. If no unknown tokens remain, finish.
4. If `LLM_BASE_URL` is unset, finish without a network call. Unknowns stay unknown.
5. One `POST {LLM_BASE_URL}/chat/completions` for the remaining tokens, model `LLM_MODEL` or `generate`, `temperature: 0`, 20-second timeout, bearer `OPENAI_API_KEY` when set. Same env names as [`packages/services/src/label-cleanup.ts`](../../../packages/services/src/label-cleanup.ts). The worker only sees them when they are in the worker process environment. `apps/web/.env.local` does not apply to the worker. [environment](../environment.md) says to export the three variables in the shell before `pnpm dev`.
6. On `429`, wait 10 seconds and retry that call once. There is no wait before the first call, because the button is not in the same instant as label cleanup. A second `429`, a timeout, or a body that is not the object below finishes the job with no new rows.
7. Download every http(s) URL on the kept proposals at once. Each download has a 10-second timeout and a 1 MB cap. Refuse any other scheme, `localhost`, `.local`, and private, link-local, and metadata addresses. A non-200 drops that citation. Do not retry the download.
8. Keep a proposal only when the evidence quote is a case-sensitive substring of the page text after tags are removed and whitespace is collapsed. If the evidence quote is missing, write nothing for that token. If the evidence quote is present and the regulatory quote is missing or the regulatory object is absent, write the ingredient without a regulatory row.

### Rows written

One transaction per kept token:

- `Ingredient`: `displayName` from the reply; `slug` from the normalized display name with spaces turned into hyphens. A slug conflict leaves that token `unknown` and does not attach citations to the existing row.
- `IngredientAlias`: the label token, `nameType` `common`, `normalized` from the shared function.
- `IngredientProfile`: `originSummary` is `plant`, `synthetic`, `animal`, `mineral`, or `mixed`; `manufacturerUse` and `summary` are non-empty. An invalid profile drops the token.
- `Evidence`: one row. `claimType` is `safety`, `function`, or `controversy`. `publishedOn` is null. `sourceQuote` is stored and never selected by the read API. `strength` is set in code from the evidence publisher, after trim and case-folding:
  - `strong` for an exact match of: U.S. Food and Drug Administration, FDA, European Food Safety Authority, EFSA, World Health Organization, WHO, European Medicines Agency, EMA, Health Canada, Codex Alimentarius Commission, JECFA
  - `moderate` when the publisher contains the whole word `Journal`
  - `limited` otherwise
- `RegulatoryStatus`, only when its quote was on its page: `jurisdiction` matching `^[A-Z]{2,8}$`, non-empty `statusText`, `authority`, `sourceUrl`, and `sourceQuote`. `asOfDate` is the UTC calendar date of the write.
- `CaptureItem` for that `captureId` and `sortOrder`, and only while it is still `unknown`: set `matched` and `ingredientId`.

No preference flags. The model cannot add a token that was not on the capture.

Reply shape. Each array element is checked on its own. A bad element drops that token. A body that is not this object drops every token.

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

### Specs in this component

- New feature spec `docs/specs/capture/encyclopedia-lookup.md` for the route, the job, the reply, the strength list, and the screen contract in the next section.
- [capture read](../capture/read.md) gains `lookupStatus`.
- [environment](../environment.md) states that the worker process needs `LLM_BASE_URL`, `OPENAI_API_KEY`, and `LLM_MODEL`.
- [web](../web.md) lists the new route beside the other capture endpoints. The Analyze paragraph stays for component 2.

### Backend tests

Route tests in `tests/integration/encyclopedia-lookup.test.ts`, PGlite, `enqueue` mocked, following [`tests/integration/process.test.ts`](../../../tests/integration/process.test.ts):

- Signed out: `401` `UNAUTHENTICATED`.
- Another user's capture: `404` `CAPTURE_NOT_FOUND`.
- Status `uploaded`: `409` `CAPTURE_NOT_PARSED`, enqueue not called.
- Parsed capture whose items are all `matched`: `200` `{ lookupStatus: "idle" }`, enqueue not called.
- Parsed capture with one `unknown` and one `ambiguous`: `202` `{ lookupStatus: "running" }`, one message `{ type: "encyclopedia-lookup", captureId, userId }` and no token list.
- Second POST inside the window: `409` `LOOKUP_IN_PROGRESS`.
- Non-empty body: `400` `LOOKUP_BODY_NOT_ALLOWED`.
- `GET /api/captures/:id` on that capture includes `lookupStatus: "running"`. A capture that never started a lookup includes `idle`.

Job tests call `runEncyclopediaLookup` with `fetch` stubbed:

- Evidence quote and regulatory quote both on the page: one ingredient, alias, profile, evidence, and regulatory row; the capture item is `matched`. A following `getCapture` has the profile, evidence, and regulatory status, and no `sourceQuote`.
- Evidence quote absent: no ingredient, item stays `unknown`, `lookupStatus` is `finished`.
- Evidence quote present, regulatory quote absent: ingredient and evidence exist, `regulatoryStatuses` is `[]`.
- `regulatory` omitted: same as an absent regulatory quote.
- Publisher `FDA` stores `strong`. Publisher `Journal of Food Science` stores `moderate`. Publisher `Trade Association` stores `limited`.
- One of two ingredient objects fails the shape: the valid one is kept, the other stays `unknown`.
- Body is not the object above: no inserts, `lookupStatus` `finished`.
- First model response `429`, second response valid and quoted: one model retry, rows written.
- Two `429`s: no rows, `lookupStatus` `finished`.
- `LLM_BASE_URL` unset: no `fetch`, unknowns remain, `lookupStatus` `finished`.
- URL `http://127.0.0.1/secret`: no fetch to that host, token stays `unknown`.
- Page returns `500`: token stays `unknown`, with no second download.
- A download timeout drops that token the same way, with no second download.
- Alias already points at one ingredient: item links to it, no second ingredient, no model call when it was the only unknown.
- Message `userId` does not own the capture: no writes.
- After a kept row, `processCapture` on a new capture tokenizes that same name and returns `matched` without enqueueing a lookup.

`pnpm test`, `pnpm typecheck`, and `pnpm build` pass. Tests never call Classroom or the network.

## Component 2 — Analyze screen

Depends on component 1. Do not change the route, the worker, or the write rules.

[`apps/web/components/analyze-panel.tsx`](../../../apps/web/components/analyze-panel.tsx) already loads `GET /api/captures/:id` once after Analyze, and already renders the profile summary and [`apps/web/components/ingredient-sources.tsx`](../../../apps/web/components/ingredient-sources.tsx). It does not render `regulatoryStatuses`. `fetchCaptureDetail` is the refetch.

Build only this:

- After a parsed capture loads, if any item is `unknown` and `lookupStatus` is `idle` or `finished`, show one button: `Look up unknown ingredients`. Hide it when every item is `matched` or `ambiguous`, and while `lookupStatus` is `running` and the request is inside the 3-minute window.
- The button sends `POST /api/captures/:id/lookup` with no body.
- `202`: replace the button with the text `Looking up ingredients…` and call `GET /api/captures/:id` every 3 seconds.
- `409` `LOOKUP_IN_PROGRESS`: the job is already running. Show the same waiting text and poll. Do not treat it as a failure toast.
- Opening a capture whose GET already says `running` starts that same poll without another press.
- Stop the poll when `lookupStatus` is `finished`, or the GET returns `401` or `404`. A `finished` capture with remaining `unknown` rows shows those rows as `Not in encyclopedia` and shows the button again.
- If the poll is still `running` after 3 minutes, show the button again so the reclaim POST can run.
- On `finished`, redraw from that GET. Newly matched rows use the existing name, profile summary, and Sources block. Add the regulatory lines that are not on screen today: for each entry, `jurisdiction`, `statusText`, and `authority` linked when `sourceUrl` is http(s). Keep the API order. Do not render `sourceQuote`.
- `200` with `lookupStatus: "idle"` means there was nothing to look up. Do not poll.
- Analyze itself stays one press and one detail fetch. It does not start the lookup and does not poll.

Update the Analyze paragraph in [web](../web.md) and the screen section of `docs/specs/capture/encyclopedia-lookup.md` so they match this behavior.

Browser check, with the worker running: analyze a label that has one known ingredient and one unknown. Confirm the unknown row stays `Not in encyclopedia` with no further presses. Press the lookup button once. Confirm the waiting text, then confirm that a stubbed or already-known completion turns that row into a match with sources and a regulatory line, and that a dropped token stays `Not in encyclopedia` without another press. Confirm a label with no unknowns never shows the button. There is no component-test harness for this panel; do not add one.
