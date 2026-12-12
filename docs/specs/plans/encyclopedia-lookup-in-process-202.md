# Encyclopedia lookup: 202 in the web process, then poll

**Status: not implemented.** Starts from [`feat/encyclopedia-llm-request`](../../../) as built today: claim, model call, citation checks, and row writes already live in the web process. This plan only changes **when the POST returns** and **how Analyze learns the run is done**.

[`encyclopedia-lookup-in-request.md`](encyclopedia-lookup-in-request.md) is the current design (await the run, `200` finished capture). [`encyclopedia-miss-backfill.md`](encyclopedia-miss-backfill.md) is the queue + worker design (`202` + `enqueue`). This plan is a third shape: **`202` + keep running in the same web process + client poll**. No worker, no queue message, no second container.

```mermaid
sequenceDiagram
  participant Analyze
  participant Lookup as "POST /lookup"
  participant Run as "runEncyclopediaLookup"
  participant Read as "GET /captures/:id"

  Analyze->>Lookup: press Look up unknown ingredients
  Lookup->>Lookup: claim running
  Lookup-->>Analyze: 202 lookupStatus running
  Lookup->>Run: after(response) continue
  Analyze->>Read: poll while running
  Run->>Run: model, citations, writes, finished
  Read-->>Analyze: lookupStatus finished + items
```

## Goal

Let the person keep using the rest of the app (other captures, favorites, preferences) while a lookup is in flight, without adding a worker service or Compose changes beyond the LLM env the web process already needs.

## Decisions

- Stay on this branch’s runner in `packages/domain` and the injected seams in `packages/services`. Do not port `apps/worker/src/encyclopedia-lookup.ts` from the sister branch.
- Do not call `enqueue`. Do not edit `apps/worker`, `packages/services/src/queue.ts`, or Compose services.
- After a successful claim, the route schedules `runEncyclopediaLookup(...)` with Next.js `after()` from `next/server` (Next 15.5 in `apps/web`) so the work continues after the response is sent. Do not rely on a bare `void promise` alone.
- The POST returns as soon as the claim succeeds: `202 { "lookupStatus": "running" }`. It does not return the finished capture body.
- Analyze polls `GET /api/captures/:id` until `lookupStatus` is `finished` (or leaves and refetches on return). Polling is scoped to the capture that was claimed; it must not block navigating to other screens.
- Idle, auth, parse, in-progress, and body errors stay as they are today, except there is no POST-time `500 LOOKUP_FAILED` for a run that throws after the response — that failure is recorded by the runner’s `finally` (`lookupStatus: "finished"`) and surfaces on the next GET.
- LLM settings stay on the web process (`LLM_*` / `LOOKUP_*` from `apps/web/.env.local`). No worker env export step.
- Preference-flag behavior already on this branch stays unchanged.
- Shorten the reclaim window from **3 minutes to 90 seconds** (one and a half minutes). A crashed or abandoned `running` claim can be reclaimed sooner; a healthy run (model ≤45s, optional 10s 429 wait, citations) still fits inside 90s with margin. Keep one shared constant everywhere the window is enforced or displayed.
- On the lookup route only, set Next.js `export const maxDuration = 120` so hosts that enforce a per-function ceiling (for example Vercel) give `after()` enough time for the worst-case model path. Do not set `maxDuration` on other routes.

## What stays unchanged

- `claimEncyclopediaLookup`, `readEncyclopediaLookupTarget`, `runEncyclopediaLookup`, citation rules, model prompt, redirects, flag catalog writes (only the stale/reclaim duration changes)
- `GET /api/captures` and `GET /api/captures/:id` field shapes (`lookupStatus`, `lookupStartedAt` already present)
- Schema / migration `0004_lookup_status`
- Queue discard loop and production Compose (still no worker service)

## Reclaim window (3 minutes → 90 seconds)

Today the stale claim window is 3 minutes in both server and UI. Change it to **90_000 ms** in every place that hard-codes or documents that window:

- [`packages/domain/src/encyclopedia-lookup.ts`](../../../packages/domain/src/encyclopedia-lookup.ts) — `LOOKUP_STALE_MS`
- [`apps/web/components/analyze-panel.tsx`](../../../apps/web/components/analyze-panel.tsx) — `LOOKUP_STALE_MS` (button reclaim timer)
- [`tests/integration/encyclopedia-lookup.test.ts`](../../../tests/integration/encyclopedia-lookup.test.ts) — cases that seed `lookupStartedAt` “inside the window” vs “older than the window”
- [`docs/specs/capture/encyclopedia-lookup.md`](../capture/encyclopedia-lookup.md) — every “3 minutes” reclaim rule becomes “90 seconds” / “one and a half minutes”

`LOOKUP_IN_PROGRESS` (`409`) still means “`running` and `lookupStartedAt` is newer than the window”; only the window length changes.

## Route `maxDuration` (lookup only)

File: [`apps/web/app/api/captures/[id]/lookup/route.ts`](../../../apps/web/app/api/captures/[id]/lookup/route.ts)

Add next to the existing `export const dynamic = "force-dynamic"`:

```ts
export const maxDuration = 120;
```

**Why 120.** `after()` shares this route’s invocation budget on serverless hosts. The lookup’s intentional caps are:

- model attempt: 45s  
- one 429 wait: 10s  
- model retry: 45s  
- citation downloads in parallel: about 10s (plus a possible redirect)

Worst case is roughly **110s**. **120** covers that with a little margin. A typical run without 429 stays well under 60s; raising the ceiling is not billed as reserved time on common providers — they charge for time used.

**Scope.** Only this route. Other App Router handlers keep the platform default. On the current always-on Docker web container the value is mostly a no-op, but it documents the intended budget and protects a future serverless deploy of the same code.

**Reclaim vs duration.** The **90-second** reclaim window is for a stuck `running` row after a crash/kill. `maxDuration = 120` is so a *healthy* worst-case `after()` run can finish before the host stops the invocation. They are related but not the same number: reclaim can be shorter than max so a dead claim becomes pressable again without waiting the full function ceiling.

Document `maxDuration = 120` on this route in [`docs/specs/capture/encyclopedia-lookup.md`](../capture/encyclopedia-lookup.md) (Constraints or Behavior).

## Component 1 — Route

File: [`apps/web/app/api/captures/[id]/lookup/route.ts`](../../../apps/web/app/api/captures/[id]/lookup/route.ts)

Today: claim → `await runEncyclopediaLookup` → `getCapture` → `200` capture.

Change to:

1. Export `maxDuration = 120` on this file only (see above).
2. Auth, empty body, `readEncyclopediaLookupTarget`, and claim — same as now.
3. `200 { "lookupStatus": "idle" }` when there is nothing to look up — same.
4. On successful claim: register  
   `after(() => runEncyclopediaLookup(id, userId, completeEncyclopediaLookup, downloadCitationPage))`  
   with error logging inside that callback (the runner still sets `finished` in `finally`).
5. Return `202 { "lookupStatus": "running" }` immediately. Do not call `getCapture` on this path.
6. `LookupError` responses unchanged (`401` / `404` / `409` / `400`).
7. Drop the post-run `getCapture` `500` path for the happy path. A throw **before** `after()` / response (claim failures already handled) can still be `500` with message `the lookup could not be started` if something unexpected fails during claim setup.

Responses after this change:

| Status | Body | When |
|---|---|---|
| `200` | `{ lookupStatus: "idle" }` | Parsed, no unknown items |
| `202` | `{ lookupStatus: "running" }` | Claimed; run scheduled in-process |
| `400` | `LOOKUP_BODY_NOT_ALLOWED` | Non-empty body |
| `401` | `UNAUTHENTICATED` | Signed out |
| `404` | `CAPTURE_NOT_FOUND` | Missing / foreign |
| `409` | `CAPTURE_NOT_PARSED` / `LOOKUP_IN_PROGRESS` | Same rules as today, with the **90-second** reclaim window |
| `500` | `LOOKUP_FAILED` | Unexpected failure **starting** the lookup (not model/citation failures after `202`) |

## Component 2 — Analyze screen

File: [`apps/web/components/analyze-panel.tsx`](../../../apps/web/components/analyze-panel.tsx)

Today: `handleLookup` awaits the POST until a `finished` capture arrives; waiting text covers that single request; comment says no network polling.

Change to:

1. On POST `202`: set local capture `lookupStatus` to `running` (use server claim time if you add it later; until then request time is fine for the reclaim timer, same as today’s `409` path).
2. Start a poll of `GET /api/captures/:id` on an interval (recommend **2s**, stop when `finished`, on unmount, or when the selected capture id changes). Replace detail state from the GET body when `id` still matches.
3. Show **Looking up ingredients…** while `lookupStatus === "running"` within the reclaim window **or** while this capture id is in an active poll set — not only while the POST promise is pending.
4. Allow changing selected capture, visiting other workspace routes, and using favorites/preferences while a lookup runs. Do not put a global app lock on `pendingLookups`.
5. If the user returns to a capture that is `running`, resume polling (today opening a running capture sends no GET refresh loop — add one).
6. `200` idle: stop, no poll. `409` in progress: keep button hidden / reclaim timer, no failure toast (same as today). Network failure on POST: error toast. Poll GET failures: soft retry a few times, then toast and leave reclaim UI.
7. Stop condition is `lookupStatus === "finished"`, not “every item matched”. Dropped tokens stay unknown.

Optional UX (same component): keep a per-capture “lookup in flight” chip on the capture list so a backgrounded lookup is visible when another capture is selected.

## Component 3 — Spec and plan index

Update [`docs/specs/capture/encyclopedia-lookup.md`](../capture/encyclopedia-lookup.md):

- Behavior: POST returns `202` after claim; run continues via `after()` in the web process; no enqueue.
- Screen: polls detail GET while `running`; does not block the rest of the app.
- Reclaim: `running` is reclaimable when `lookupStartedAt` is at least **90 seconds** old (was 3 minutes).
- Duration: this route exports **`maxDuration = 120`**; other routes unchanged.
- Verify: browser check includes navigate away + return, or second capture, while lookup completes; confirm the button returns at 90 seconds for a stuck `running` row.
- Constraints: still no worker/queue; remove “no polling” / “background polling out of scope” where they conflict.
- Out of scope: automatic lookup after Analyze; queue/worker; separate worker container.

Add this plan to [`docs/specs/plans/README.md`](README.md). Leave the two older plans as historical alternatives.

No new ADR unless the team wants one; ADR-0014 stays label-cleanup-only. Note in the feature spec that continuation uses `after()`, not the jobs queue.

## Component 4 — Tests

File: [`tests/integration/encyclopedia-lookup.test.ts`](../../../tests/integration/encyclopedia-lookup.test.ts)

Route tests that today expect `200` + finished capture body after POST must change:

- Successful claim → `202 { lookupStatus: "running" }` and row `lookupStatus === "running"` **immediately**.
- Flush or await the scheduled `after()` work (mock `after` to run the callback inline in tests, or expose a test hook). Then assert `finished` and encyclopedia rows via `getCapture` / Prisma — same assertions as today’s post-conditions, just not on the POST body.
- Idle / 401 / 404 / 409 / non-empty body cases stay.
- Reclaim and “second lookup after finished” still claim; they return `202` again. Reclaim fixtures use **90 seconds** (not 3 minutes) for “inside window” vs “stale.”
- Unexpected throw **inside** the scheduled run: POST already returned `202`; after the run, `lookupStatus` is `finished` (existing runner `finally`). Do not expect POST `500` for download throws after schedule.
- Runner-only describe blocks that call `runEncyclopediaLookup` directly stay as they are.

No new worker tests. No `enqueue` mock.

There is still no component-test harness for Analyze; browser verify covers polling. Do not add a Playwright suite in this plan unless the team asks.

## Environment and deploy

- One Docker web container, same as today.
- LLM / `LOOKUP_` vars on the web service only.
- No Compose worker service, no `pnpm dev` worker requirement for lookup.
- Accept the tradeoff: a web process crash or deploy mid-run leaves `running` until the **90-second** reclaim; the next press reclaims. Document that shorter window in the feature spec.
- `maxDuration = 120` on the lookup route is required in code for serverless hosts that read it; Compose/Node does not need a matching env var.

## Implementation order

1. Spec edits for the new contract, including the **90-second** reclaim window and route **`maxDuration = 120`** (so tests and UI share one source of truth).
2. `LOOKUP_STALE_MS` → `90_000` in domain and Analyze, plus matching test fixtures.
3. Route: `maxDuration = 120`, `after()`, `202` response, plus route test updates.
4. Analyze poll + non-blocking UI.
5. Manual verify: lookup, switch capture / open favorites, return, see finished breakdown; confirm stuck `running` becomes reclaimable at 90 seconds.
6. `pnpm test`, `pnpm typecheck`, `pnpm build`.

## Explicit non-goals

- Merging or re-applying `feat/encyclopedia-miss-backfill` worker code
- In-process thread pool / `worker_threads` for the model call
- WebSockets / SSE (poll GET is enough)
- Auto-lookup on Analyze
- Changing citation or model prompt rules
