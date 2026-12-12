# Encyclopedia lookup in the request

**Status: not implemented.** The scan already matches label tokens to encyclopedia aliases. This plan is the follow-up for tokens that stay `unknown`. A second button runs the lookup inside the POST, and the response is the finished capture.

This branch has the scan, the alias match, and the Analyze panel. It does not have lookup columns, a lookup route, an encyclopedia job, or `docs/specs/capture/encyclopedia-lookup.md`. [`apps/worker/src/index.ts`](../../../apps/worker/src/index.ts) still logs and discards every queue message. [`packages/services/src/queue.ts`](../../../packages/services/src/queue.ts) is the generic `enqueue` seam and nothing on this branch sends an encyclopedia message. This plan builds the lookup. It does not call `enqueue` and it does not add a worker handler.

OCR and label cleanup already run inside `POST /api/captures/:id/process` in the Next.js process. The lookup is the same kind of wait. The model call times out at 20 seconds. A single HTTP 429 waits 10 seconds and retries once. Citation downloads run together, with a 10-second cap each. A slow run is about a minute, and it happens only after the user presses the lookup button. [`compose.prod.yaml`](../../../compose.prod.yaml) never starts `apps/worker`, and the worker does not read `apps/web/.env.local`. Running the lookup in the website process uses the same model settings as label cleanup.

[`docs/specs/plans/encyclopedia-miss-backfill.md`](encyclopedia-miss-backfill.md) is a different design and is not this work.

Build component 1 on its own. Component 2 starts only after that API behaves as written here.

```mermaid
sequenceDiagram
  participant Analyze
  participant Lookup as "POST /api/captures/:id/lookup"
  participant Read as "capture read"

  Analyze->>Lookup: press Look up unknown ingredients
  Lookup->>Lookup: claim, model call, citation checks
  Lookup->>Read: getCapture
  Read-->>Lookup: lookupStatus finished
  Lookup-->>Analyze: 200 capture
```

## Decisions

- The runner is new in [`packages/domain/src/encyclopedia-lookup.ts`](../../../packages/domain/src/encyclopedia-lookup.ts), beside the claim. `apps/web` imports `@project/domain`. The route injects the model call and the citation downloads, the same way [`apps/web/app/api/captures/[id]/process/route.ts`](../../../apps/web/app/api/captures/[id]/process/route.ts) passes `cleanLabelText` into `processCapture`. `packages/domain` does not import `packages/services`. The two functions are new in `packages/services/src/encyclopedia-lookup.ts`: `completeEncyclopediaLookup(tokens)` returns the ingredients array or `null`, and `downloadCitationPage(url)` returns the page text or `null`. [ADR-0014](../../adr/0014-llm-label-cleanup.md) still governs label cleanup only.
- `normalize` stays in [`packages/domain/src/process.ts`](../../../packages/domain/src/process.ts). The runner imports it from there. It does not move to `packages/db`. The worker does not run this lookup, so it does not need the function.
- The lookup does not use the queue. Do not edit `apps/worker`, `packages/services/src/queue.ts`, or [`apps/worker/README.md`](../../../apps/worker/README.md). The discard loop stays.
- `POST /api/captures/:id/process` is unchanged. It still returns the breakdown and does not start this lookup.
- `ambiguous` items are not misses. They are not sent to the model.
- A kept miss becomes a global encyclopedia ingredient. The next scan matches it through the alias, with no second lookup.
- No new npm dependency. Shape checks are plain TypeScript, same as label cleanup.
- The model may propose a citation. A row is stored only when the quote is on the fetched page. This is a new seam.
- A page download is one attempt. A timeout, a dropped connection, an HTTP 500, or a quote that is not on the page drops that ingredient. A later press of the button starts a new lookup, including a new model call.
- There is no worker container, no settings screen, and no model key in Postgres. [`.github/scripts/deploy-vm.sh`](../../../.github/scripts/deploy-vm.sh) still rewrites only the `web` and `migrate` image tags.

## Component 1 — Backend

### Schema

Append migration `packages/db/prisma/migrations/0004_lookup_status.sql`. Do not edit `0003_encyclopedia.sql`. Update [`packages/db/prisma/schema.prisma`](../../../packages/db/prisma/schema.prisma) to match.

On `Capture`:

- `lookup_status`: `idle` | `running` | `finished`, default `idle`
- `lookup_started_at`: nullable timestamp

Existing captures read as `idle`.

### Route the screen will call

`POST /api/captures/:id/lookup` is new, in `apps/web/app/api/captures/[id]/lookup/route.ts`. It runs the model call and the citation checks itself. The response is returned only when the lookup is finished. The browser waits on that request. The route does not enqueue a job and does not import `apps/worker`.

No request body. A non-empty body, after trimming, is `400` `LOOKUP_BODY_NOT_ALLOWED`. Auth matches the process route: `currentUserId()`, and the capture lookup is `{ id, userId }`.

The claim is `claimEncyclopediaLookup`. It is `updateMany` where the capture is `parsed`, owned by the caller, and either not `running` or `lookupStartedAt` is at least 3 minutes old. It sets `lookupStatus` to `running` and `lookupStartedAt` to the claim time. A lost race on the claim returns `409` `LOOKUP_IN_PROGRESS`. A second press while that timestamp is less than 3 minutes old returns the same `409`. A press after `finished`, when unknowns remain, runs another lookup. A press after a running lookup at least 3 minutes old reclaims it.

Responses, errors `{ error: { code, message } }`:

- `401` `UNAUTHENTICATED` — no session
- `404` `CAPTURE_NOT_FOUND` — missing or another user's capture
- `409` `CAPTURE_NOT_PARSED` — status is not `parsed`
- `409` `LOOKUP_IN_PROGRESS` — `running` and `lookupStartedAt` is less than 3 minutes ago
- `200` `{ "lookupStatus": "idle" }` — parsed, and no `unknown` items. Does not run the model. Does not change the row. `ambiguous` items are not misses.
- `200` and the capture from `getCapture` — the run finished, including a run that drops every token. `lookupStatus` is `finished`.
- `500` `LOOKUP_FAILED`, message `the lookup could not be finished` — `runEncyclopediaLookup` throws after it has set `lookupStatus` to `finished`. The claim is not reverted.

A finished `200` body is the object `getCapture` returns for `GET /api/captures/:id`. It includes `id`, `source`, `status`, `lookupStatus`, `lookupStartedAt`, `blobName`, `rawText`, `createdAt`, `updatedAt`, and `items` in label order. Each item has `sortOrder`, `rawToken`, `ingredientId`, `matchStatus`, and `ingredient` or `null`. A matched ingredient has `id`, `slug`, `displayName`, `profile`, `flags`, `evidence`, and `regulatoryStatuses`. Evidence has no `sourceQuote`. `createdAt` and `updatedAt` are ISO strings. `publishedOn` and `asOfDate` are `YYYY-MM-DD`. Dropped proposals stay `unknown` with `ingredient: null`.

The route calls `runEncyclopediaLookup(captureId, userId, completeEncyclopediaLookup, downloadCitationPage)`, then `getCapture`, then returns that capture at `200`. A page HTTP 500, a download timeout, a refused URL, a missing quote, and an unset `LLM_BASE_URL` are finished runs: `200` and the capture, with those tokens still `unknown`. A throw that escapes the runner is the `500` above. A throw from `getCapture` after the finish write is the same `500`. The client does not see `CaptureReadError`.

### Field the screen will read

Add `lookupStatus` and `lookupStartedAt` to the select in [`packages/domain/src/capture-read.ts`](../../../packages/domain/src/capture-read.ts). They appear on both `GET /api/captures` and `GET /api/captures/:id`, and on the finished lookup `200`. `lookupStatus` is `idle`, `running`, or `finished`. `lookupStartedAt` is an ISO string, or `null` when a lookup has not been claimed. The screen uses both to decide whether to show the button. It does not poll.

No other read field changes. `sourceQuote` stays internal. Evidence and `regulatoryStatuses` stay the arrays already defined in [evidence and regulatory status](../encyclopedia/evidence-and-regulatory.md).

Dropped proposals stay `unknown` with `ingredient: null`. The screen does not wait for every unknown row to become a match.

### Runner

`runEncyclopediaLookup` is new in `packages/domain`. Export it from [`packages/domain/src/index.ts`](../../../packages/domain/src/index.ts). On every exit, including a thrown error, it sets that owner's `lookupStatus` to `finished`. A `userId` that does not own the capture writes nothing and does not change the owner's `lookupStatus`.

Steps. The model settings come from the web process:

1. Load the capture by `{ id: captureId, userId }`. If it is missing, return. Reload `unknown` items.
2. If an unknown token's normalized alias points at exactly one ingredient, link that item (`matched`, that id) and do not send it to the model. If it points at more than one, leave it `unknown` and do not send it.
3. If no unknown tokens remain for the model, finish.
4. If `LLM_BASE_URL` is unset, finish without a network call. Unknowns that were not linked stay unknown.
5. One `POST {LLM_BASE_URL}/chat/completions` for the remaining tokens, model `LLM_MODEL` or `generate`, `temperature: 0`, 20-second timeout, bearer `OPENAI_API_KEY` when set. Same env names as [`packages/services/src/label-cleanup.ts`](../../../packages/services/src/label-cleanup.ts). The route's process sees `apps/web/.env.local`.
6. On `429`, wait 10 seconds and retry that call once. There is no wait before the first call. A second `429`, a timeout, or a body that is not the ingredients object finishes with no new rows.
7. Download every allowed http(s) URL on the shaped proposals at once. Each download has a 10-second timeout and a 1,000,000-byte cap. Refuse any other scheme, a URL with credentials, `localhost`, `.local`, and private, link-local, and metadata addresses. The check stays in domain, before the injected download. A non-200 drops that citation. Redirects are not followed. Do not retry the download. A network failure inside `downloadCitationPage` returns `null`.
8. Keep a proposal only when the evidence quote is a case-sensitive substring of the page text after tags are removed and whitespace is collapsed. The quote is collapsed the same way before the check. If the evidence quote is missing, or its page cannot be used, write nothing for that token. If the evidence quote is present and the regulatory quote is missing, the regulatory object is absent, or the regulatory quote is not on its page, write the ingredient without a regulatory row.

`completeEncyclopediaLookup` returns the `ingredients` array or `null`. The reply object is the JSON in the chat completion message, not the HTTP envelope. Domain checks each element on its own. A bad element drops that token. `regulatory` may be `null` or omitted. `profileSummary` is stored as `IngredientProfile.summary`.

### Rows written

One transaction per kept token:

- `Ingredient`: `displayName` from the reply. `slug` is the normalized display name with spaces turned into hyphens. A slug conflict leaves that token `unknown` and does not attach citations to the existing row.
- `IngredientAlias`: the label token, `nameType` `common`, `normalized` from `packages/domain`.
- `IngredientProfile`: `originSummary` is `plant`, `synthetic`, `animal`, `mineral`, or `mixed`. `manufacturerUse` and `summary` are non-empty after trim. An invalid profile drops the token.
- `Evidence`: one row. `claimType` is `safety`, `function`, or `controversy`. `publishedOn` is null. `sourceQuote` is stored and never selected by the read API. `strength` is set in code from the evidence publisher, after trim and case-folding:
  - `strong` for an exact match of: U.S. Food and Drug Administration, FDA, European Food Safety Authority, EFSA, World Health Organization, WHO, European Medicines Agency, EMA, Health Canada, Codex Alimentarius Commission, JECFA
  - `moderate` when the publisher contains the whole word `Journal`
  - `limited` otherwise
- `RegulatoryStatus`, only when its quote was on its page: `jurisdiction` matching `^[A-Z]{2,8}$`, non-empty `statusText`, `authority`, `sourceUrl`, and `sourceQuote`. `asOfDate` is the UTC calendar date of the write.
- `CaptureItem` for that `captureId` and `sortOrder`, and only while it is still `unknown`: set `matched` and `ingredientId`. If that update does not apply, the transaction rolls back.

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

### Environment

Locally the route sees `LLM_BASE_URL`, `OPENAI_API_KEY`, and `LLM_MODEL` from `apps/web/.env.local`. None is prefixed with `NEXT_PUBLIC_`. Unset `LLM_BASE_URL` skips the model call. Do not add a shell-export step for the worker.

Production still needs those three names on the existing web service and in `/home/excsi/ingredia/runtime-secrets`. Compose does not forward them today. There is no worker service to configure.

### Specs in this component

- New feature spec `docs/specs/capture/encyclopedia-lookup.md` for the route, the runner, the reply, the strength list, and the screen contract in the next section. The route runs the lookup and returns the finished capture at `200`. There is no enqueue, no `202`, and no worker module.
- [capture read](../capture/read.md) gains `lookupStatus` and `lookupStartedAt`.
- [environment](../environment.md) states that the web process reads `LLM_BASE_URL`, `OPENAI_API_KEY`, and `LLM_MODEL` for this lookup from `apps/web/.env.local`.
- [web](../web.md) lists the new route beside the other capture endpoints. The Analyze paragraph stays for component 2.

### Backend tests

New `tests/integration/encyclopedia-lookup.test.ts` on PGlite, following [`tests/integration/process.test.ts`](../../../tests/integration/process.test.ts). Tests stub `fetch`. Tests never call Classroom or the network. Tests never import `apps/worker`. Runner tests call `runEncyclopediaLookup` from `@project/domain` and pass the real `completeEncyclopediaLookup` and `downloadCitationPage`. The route's services mock includes those two functions. `enqueue` is not a seam in these tests.

Route cases:

- `returns 401 when signed out`
- `returns 404 for another user's capture`
- `returns 409 when the capture is not parsed` — the row stays `uploaded`. `fetch` is not called.
- `returns idle when every item is matched` — `200` `{ "lookupStatus": "idle" }`. The row stays `idle` and `lookupStartedAt` stays null.
- `returns the finished capture for an unknown item and leaves an ambiguous item` — set `LLM_BASE_URL` and stub `fetch` with a quoted page. The POST returns `200`. The body is the capture, `lookupStatus` is `finished`, the unknown token is `matched`, and the ambiguous token is unchanged. The body has no `sourceQuote`. A capture that never started a lookup reads `lookupStatus: "idle"` from `GET /api/captures/:id`. After this POST, that GET reads `finished`.
- `returns 409 when a lookup is already inside the window` — seed `lookupStatus: "running"` and a `lookupStartedAt` inside the window. The POST returns `409` and does not call `fetch`.
- `rejects a non-empty body` — `400` `LOOKUP_BODY_NOT_ALLOWED`.
- `reclaims a running lookup older than 3 minutes` — the POST returns `200` and `lookupStatus: "finished"`.
- `starts another lookup after finished when unknowns remain` — the POST returns `200` and the finished capture.
- `returns 500 when the lookup throws after finishing` — the injected download throws. The runner sets `lookupStatus` to `finished`, then the rejection reaches the route. The POST returns `500` `LOOKUP_FAILED`. The row stays `finished`.

Runner cases:

- `writes encyclopedia rows when both quotes are on the page`
- `writes nothing when the evidence quote is absent`
- `stores evidence without a regulatory row when the regulatory quote is not on the page`
- `stores evidence without a regulatory row when regulatory is omitted`
- `stores strength from the publisher` — `FDA` stores `strong`, `Journal of Food Science` stores `moderate`, `Trade Association` stores `limited`.
- `keeps a valid ingredient object and leaves the invalid one unknown`
- `writes nothing when the model body is not the ingredients object`
- `retries the model once after 429 and then writes rows`
- `finishes with no rows after two 429 responses`
- `does not call fetch when LLM_BASE_URL is unset`
- `does not fetch a private address and leaves the token unknown`
- `leaves the token unknown when the page returns 500 and does not download again`
- `drops a token when the page download times out and does not download again`
- `leaves the token unknown when the display-name slug already exists`
- `links an alias that already points at one ingredient and does not call the model`
- `writes nothing when the message user does not own the capture`
- `matches the kept name on a later capture without a second lookup` — `processCapture` on a new capture tokenizes that same name and returns `matched`.
- A download function that throws rejects the promise, and `lookupStatus` is `finished`.

`pnpm test`, `pnpm typecheck`, and `pnpm build` pass.

## Component 2 — Analyze screen

Depends on component 1. Do not change the route, the runner, or the write rules.

[`apps/web/components/analyze-panel.tsx`](../../../apps/web/components/analyze-panel.tsx) already loads `GET /api/captures/:id` once after Analyze, and already renders the profile summary and [`apps/web/components/ingredient-sources.tsx`](../../../apps/web/components/ingredient-sources.tsx). It does not render `regulatoryStatuses`. Unknown rows already say `Not in encyclopedia`. `fetchCaptureDetail` is the load after Analyze. The lookup does not call it again.

Build only this:

- After a parsed capture loads, if any item is `unknown` and `lookupStatus` is `idle` or `finished`, show one button: `Look up unknown ingredients`. Hide it when every item is `matched` or `ambiguous`, and while `lookupStatus` is `running` and `lookupStartedAt` is less than 3 minutes ago. While the lookup POST is in flight, the button is replaced by the waiting text.
- The button sends `POST /api/captures/:id/lookup` with no body. The browser waits on that request. While it waits, the button is replaced by `Looking up ingredients…`.
- `200` and a capture with `lookupStatus: "finished"`: render that response. Newly matched rows use the existing name, profile summary, and Sources block, plus one line per regulatory entry: `jurisdiction`, `statusText`, and `authority` linked when `sourceUrl` is http(s), in API order. Do not render `sourceQuote`. There is no follow-up GET and no 3-second poll.
- `200` `{ "lookupStatus": "idle" }`: there was nothing to look up. Do not poll.
- `409` `LOOKUP_IN_PROGRESS`: the lookup is already running. Do not poll. Do not treat it as a failure toast. The button stays hidden until `lookupStartedAt` from the loaded capture is at least 3 minutes old.
- Opening a capture whose GET already says `running` does not poll and does not start a lookup. The button comes back when `lookupStartedAt` is at least 3 minutes old, so the reclaim POST can run.
- `500` `LOOKUP_FAILED`: show the error. Do not render a capture from that body. When the runner threw after the finish write, the row is already `finished`. The next load of the capture reads it.
- A `finished` capture with remaining `unknown` rows shows those rows as `Not in encyclopedia` and shows the button again.
- Analyze itself stays one press and one detail fetch. It does not start the lookup.

Update the Analyze paragraph in [web](../web.md) and the screen section of `docs/specs/capture/encyclopedia-lookup.md` so they match this behavior.

Browser check: analyze a label that has one known ingredient and one unknown. Confirm the unknown row stays `Not in encyclopedia` with no further presses. Press the lookup button once. Confirm the waiting text while the POST is in flight, then confirm that a stubbed or already-known completion turns that row into a match with sources and a regulatory line, and that a dropped token stays `Not in encyclopedia` without another press. Confirm a label with no unknowns never shows the button. There is no component-test harness for this panel; do not add one.
