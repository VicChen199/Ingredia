# Encyclopedia lookup in the request

**Status: not implemented.** This plan replaces the queue job with a lookup that finishes inside the POST. The scan, the alias match, the reply shape, the citation checks, and the rows written stay as they are.

OCR and label cleanup already run inside `POST /api/captures/:id/process` in the Next.js process. The lookup is the same kind of wait. The model call times out at 20 seconds. A single HTTP 429 waits 10 seconds and retries once. Citation downloads run together, with a 10-second cap each. A slow run is about a minute, and it happens only after the user presses the lookup button. The queue version is the wrong shape for production: [`compose.prod.yaml`](../../../compose.prod.yaml) never starts `apps/worker`, and the worker does not read `apps/web/.env.local`. Running the lookup in the website process uses the same model settings as label cleanup.

[`docs/specs/plans/encyclopedia-miss-backfill.md`](encyclopedia-miss-backfill.md) stays as written. This plan is the lookup that ships.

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

- The runner moves from [`apps/worker/src/encyclopedia-lookup.ts`](../../../apps/worker/src/encyclopedia-lookup.ts) into [`packages/domain/src/encyclopedia-lookup.ts`](../../../packages/domain/src/encyclopedia-lookup.ts), beside the claim. `apps/web` may import `@project/domain`. The worker may not ([ADR-0009](../../adr/0009-domain-web-only.md)), which is why the job was written in the worker. `normalize` stays in `packages/db`. The route injects the model call and the citation downloads, the same way [`apps/web/app/api/captures/[id]/process/route.ts`](../../../apps/web/app/api/captures/[id]/process/route.ts) passes `cleanLabelText` into `processCapture`. `packages/domain` does not import `packages/services`. The two functions live in `packages/services/src/encyclopedia-lookup.ts`: `completeEncyclopediaLookup(tokens)` returns the ingredients array or `null`, and `downloadCitationPage(url)` returns the page text or `null`. [ADR-0014](../../adr/0014-llm-label-cleanup.md) still governs label cleanup only.
- These files lose the queue path. [`apps/web/app/api/captures/[id]/lookup/route.ts`](../../../apps/web/app/api/captures/[id]/lookup/route.ts) stops calling `enqueue`. `revertEncyclopediaLookupClaim` leaves the domain module; only the enqueue failure used it. [`apps/worker/src/index.ts`](../../../apps/worker/src/index.ts) drops the `encyclopedia-lookup` branch. No other message type is handled, so the loop logs and discards every message, and [`apps/worker/src/encyclopedia-lookup.ts`](../../../apps/worker/src/encyclopedia-lookup.ts) is deleted. [`packages/services/src/queue.ts`](../../../packages/services/src/queue.ts) stays. The generic `enqueue` seam stays.
- `POST /api/captures/:id/process` is unchanged. It still returns the breakdown and does not start this lookup.
- No schema change. `lookup_status` and `lookup_started_at` stay.
- The lookup does not stay on the queue. There is no worker container, no settings screen, and no model key in Postgres. [`.github/scripts/deploy-vm.sh`](../../../.github/scripts/deploy-vm.sh) still rewrites only the `web` and `migrate` image tags.

## Lookup route

`POST /api/captures/:id/lookup` in `apps/web/app/api/captures/[id]/lookup/route.ts` runs the model call and the citation checks itself. The response is returned only when the lookup is finished. The browser waits on that request. The route does not enqueue a job and does not import `apps/worker`.

No request body. A non-empty body, after trimming, is `400` `LOOKUP_BODY_NOT_ALLOWED`. Auth stays `currentUserId()`, and the capture lookup stays `{ id, userId }`.

The claim stays `claimEncyclopediaLookup`. It still sets `lookupStatus` to `running` and `lookupStartedAt` to the claim time. A second press while that timestamp is less than 3 minutes old returns `409` `LOOKUP_IN_PROGRESS`. A press after `finished`, when unknowns remain, runs another lookup. A press after a running lookup at least 3 minutes old reclaims it. A lost race on the claim returns `409` `LOOKUP_IN_PROGRESS`.

Responses, errors `{ error: { code, message } }`:

- `401` `UNAUTHENTICATED` — no session
- `404` `CAPTURE_NOT_FOUND` — missing or another user's capture
- `409` `CAPTURE_NOT_PARSED` — status is not `parsed`
- `409` `LOOKUP_IN_PROGRESS` — `running` and `lookupStartedAt` is less than 3 minutes ago
- `200` `{ "lookupStatus": "idle" }` — parsed, and no `unknown` items. Does not run the model. Does not change the row. `ambiguous` items are not misses.
- `200` and the capture from `getCapture` — the run finished, including a run that drops every token. `lookupStatus` is `finished`.
- `500` `LOOKUP_FAILED`, message `the lookup could not be finished` — `runEncyclopediaLookup` throws after it has set `lookupStatus` to `finished`. The claim is not reverted.

A finished `200` body is the object `getCapture` already returns for `GET /api/captures/:id`. It includes `id`, `source`, `status`, `lookupStatus`, `blobName`, `rawText`, `createdAt`, `updatedAt`, and `items` in label order. Each item has `sortOrder`, `rawToken`, `ingredientId`, `matchStatus`, and `ingredient` or `null`. A matched ingredient has `id`, `slug`, `displayName`, `profile`, `flags`, `evidence`, and `regulatoryStatuses`. Evidence has no `sourceQuote`. `createdAt` and `updatedAt` are ISO strings. `publishedOn` and `asOfDate` are `YYYY-MM-DD`. Dropped proposals stay `unknown` with `ingredient: null`.

The route calls `runEncyclopediaLookup(captureId, userId, completeEncyclopediaLookup, downloadCitationPage)`, then `getCapture`, then returns that capture at `200`. A page HTTP 500, a download timeout, a refused URL, a missing quote, and an unset `LLM_BASE_URL` are finished runs: `200` and the capture, with those tokens still `unknown`. A throw that escapes the runner is the `500` above. A throw from `getCapture` after the finish write is the same `500`. The client does not see `CaptureReadError`.

Capture reads still include `lookupStatus` on `GET /api/captures` and `GET /api/captures/:id`. Values stay `idle`, `running`, and `finished`.

### Runner

`runEncyclopediaLookup` lives in `packages/domain`. On every exit, including a thrown error, it sets that owner's `lookupStatus` to `finished`. A `userId` that does not own the capture writes nothing and does not change the owner's `lookupStatus`.

Steps, unchanged except that they run in the request and the model settings come from the web process:

1. Load the capture by `{ id: captureId, userId }`. If it is missing, return. Reload `unknown` items.
2. If an unknown token's normalized alias points at exactly one ingredient, link that item (`matched`, that id) and do not send it to the model. If it points at more than one, leave it `unknown` and do not send it.
3. If no unknown tokens remain for the model, finish.
4. If `LLM_BASE_URL` is unset, finish without a network call. Unknowns that were not linked stay unknown.
5. One `POST {LLM_BASE_URL}/chat/completions` for the remaining tokens, model `LLM_MODEL` or `generate`, `temperature: 0`, 20-second timeout, bearer `OPENAI_API_KEY` when set. Same env names as [`packages/services/src/label-cleanup.ts`](../../../packages/services/src/label-cleanup.ts). The route's process sees `apps/web/.env.local`.
6. On `429`, wait 10 seconds and retry that call once. There is no wait before the first call. A second `429`, a timeout, or a body that is not the ingredients object finishes with no new rows.
7. Download every allowed http(s) URL on the shaped proposals at once. Each download has a 10-second timeout and a 1,000,000-byte cap. Refuse any other scheme, a URL with credentials, `localhost`, `.local`, and private, link-local, and metadata addresses. The check stays in domain, before the injected download. A non-200 drops that citation. Redirects are not followed. Do not retry the download. A network failure inside `downloadCitationPage` returns `null`.
8. Keep a proposal only when the evidence quote is a case-sensitive substring of the page text after tags are removed and whitespace is collapsed. The quote is collapsed the same way before the check. If the evidence quote is missing, or its page cannot be used, write nothing for that token. If the evidence quote is present and the regulatory quote is missing, the regulatory object is absent, or the regulatory quote is not on its page, write the ingredient without a regulatory row.

The reply object is unchanged. It is the JSON in the chat completion message, not the HTTP envelope. `completeEncyclopediaLookup` returns the `ingredients` array or `null`. Domain checks each element on its own. A bad element drops that token. `regulatory` may be `null` or omitted. `profileSummary` is stored as `IngredientProfile.summary`.

### Environment

Locally the route sees `LLM_BASE_URL`, `OPENAI_API_KEY`, and `LLM_MODEL` from `apps/web/.env.local`. None is prefixed with `NEXT_PUBLIC_`. Unset `LLM_BASE_URL` skips the model call.

Production still needs those three names on the existing web service and in `/home/excsi/ingredia/runtime-secrets`. Compose does not forward them today. There is no worker service. The deploy script's image-tag rewrite stays as it is.

## Rows written

One transaction per kept token, unchanged:

- `Ingredient`: `displayName` from the reply. `slug` is the normalized display name with spaces turned into hyphens. A slug conflict leaves that token `unknown` and does not attach citations to the existing row.
- `IngredientAlias`: the label token, `nameType` `common`, `normalized` from `packages/db`.
- `IngredientProfile`: `originSummary` is `plant`, `synthetic`, `animal`, `mineral`, or `mixed`. `manufacturerUse` and `summary` are non-empty after trim. An invalid profile drops the token.
- `Evidence`: one row. `claimType` is `safety`, `function`, or `controversy`. `publishedOn` is null. `sourceQuote` is stored and never selected by the read API. `strength` is `strong`, `moderate`, or `limited` from the same publisher list.
- `RegulatoryStatus`, only when its quote was on its page: `jurisdiction` matching `^[A-Z]{2,8}$`, non-empty `statusText`, `authority`, `sourceUrl`, and `sourceQuote`. `asOfDate` is the UTC calendar date of the write.
- `CaptureItem` for that `captureId` and `sortOrder`, and only while it is still `unknown`: set `matched` and `ingredientId`. If that update does not apply, the transaction rolls back.

No preference flags. The model cannot add a token that was not on the capture.

## Specs in this change

Update these in the same change as the route. [`docs/specs/capture/encyclopedia-lookup.md`](../capture/encyclopedia-lookup.md) stays the contract after the behavior lands.

- [`docs/specs/capture/encyclopedia-lookup.md`](../capture/encyclopedia-lookup.md) — the route runs the lookup and returns the finished capture. Drop enqueue, `202`, the worker module, and the shell-export note. Point the runner at `packages/domain` and the injected functions at `packages/services`. The examples table uses `200` and the capture where it now says `202`. The Screen section is the screen section below.
- [`docs/specs/environment.md`](../environment.md) — the web process reads `LLM_BASE_URL`, `OPENAI_API_KEY`, and `LLM_MODEL` for this lookup from `apps/web/.env.local`. Drop the worker export instructions.
- [`docs/specs/web.md`](../web.md) — `POST /api/captures/:id/lookup` runs the lookup and returns the finished capture. The Analyze paragraph stays. The panel is not on this branch.
- [`apps/worker/README.md`](../../../apps/worker/README.md) — every message is logged and discarded.

## Tests

`tests/integration/encyclopedia-lookup.test.ts` on PGlite, following [`tests/integration/process.test.ts`](../../../tests/integration/process.test.ts). Tests stub `fetch`. Tests never call Classroom or the network. Tests never import `apps/worker`. Runner tests call `runEncyclopediaLookup` from `@project/domain` and pass the real `completeEncyclopediaLookup` and `downloadCitationPage`. The route's services mock includes those two functions. `enqueue` is not the lookup seam.

Keep these route titles. Drop the `enqueue` assertions inside them:

- `returns 401 when signed out`
- `returns 404 for another user's capture`
- `returns 409 when a lookup is already inside the window` — seed `lookupStatus: "running"` and a `lookupStartedAt` inside the window. The POST returns `409` and does not call `fetch`.
- `rejects a non-empty body`

Rewrite these route titles:

- `returns 409 when the capture is not parsed and does not enqueue` becomes `returns 409 when the capture is not parsed`. The row stays `uploaded`. `fetch` is not called.
- `returns idle and does not enqueue when every item is matched` becomes `returns idle when every item is matched`. Still `200` `{ "lookupStatus": "idle" }`. The row stays `idle` and `lookupStartedAt` stays null.
- `enqueues one lookup for an unknown item and ignores an ambiguous item` becomes `returns the finished capture for an unknown item and leaves an ambiguous item`. Set `LLM_BASE_URL` and stub `fetch` with a quoted page. The POST returns `200`. The body is the capture, `lookupStatus` is `finished`, the unknown token is `matched`, and the ambiguous token is unchanged. The body has no `sourceQuote`. A capture that never started a lookup still reads `lookupStatus: "idle"` from `GET /api/captures/:id`. After this POST, that GET reads `finished`.
- `reclaims a running lookup older than 3 minutes` keeps its title. The POST returns `200` and `lookupStatus: "finished"`.
- `starts another lookup after finished when unknowns remain` keeps its title. The POST returns `200` and the finished capture.
- `reverts the claim when enqueue throws` becomes `returns 500 when the lookup throws after finishing`. The injected download throws. The runner sets `lookupStatus` to `finished`, then the rejection reaches the route. The POST returns `500` `LOOKUP_FAILED`. The row stays `finished`.

Keep these runner titles. Change the call from `apps/worker` to the domain function:

- `writes encyclopedia rows when both quotes are on the page`
- `writes nothing when the evidence quote is absent`
- `stores evidence without a regulatory row when the regulatory quote is not on the page`
- `stores evidence without a regulatory row when regulatory is omitted`
- `stores strength from the publisher`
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
- `matches the kept name on a later capture without enqueueing a lookup`

Add one runner case: a download function that throws rejects the promise, and `lookupStatus` is `finished`.

`pnpm test`, `pnpm typecheck`, and `pnpm build` pass.

## Screen

[`apps/web/components/analyze-panel.tsx`](../../../apps/web/components/analyze-panel.tsx) is not on this branch. This section replaces the poll. The spec's Screen section is updated in the same change as the route. The panel is not edited here.

When the panel is built:

- After a parsed capture loads, if any item is `unknown` and `lookupStatus` is `idle` or `finished`, show one button: `Look up unknown ingredients`. Hide it when every item is `matched` or `ambiguous`, and while `lookupStatus` is `running` and `lookupStartedAt` is less than 3 minutes ago.
- The button sends `POST /api/captures/:id/lookup` with no body. The browser waits on that request. While it waits, the button is replaced by `Looking up ingredients…`.
- `200` and a capture with `lookupStatus: "finished"`: render that response. Newly matched rows use the existing name, profile summary, and Sources block, plus one line per regulatory entry: `jurisdiction`, `statusText`, and `authority` linked when `sourceUrl` is http(s), in API order. Do not render `sourceQuote`. There is no follow-up GET and no 3-second poll.
- `200` `{ "lookupStatus": "idle" }`: there was nothing to look up. Do not poll.
- `409` `LOOKUP_IN_PROGRESS`: the lookup is already running. Do not poll. Do not treat it as a failure toast. The button stays hidden until `lookupStartedAt` is at least 3 minutes old.
- Opening a capture whose GET already says `running` does not poll. The button comes back when the window has passed, so the reclaim POST can run.
- `500` `LOOKUP_FAILED`: show the error. Do not render a capture from that body. When the runner threw after the finish write, the row is already `finished`. The next load of the capture reads it.
- A `finished` capture with remaining `unknown` rows shows those rows as `Not in encyclopedia` and shows the button again.
- Analyze itself stays one press and one detail fetch. It does not start the lookup.
