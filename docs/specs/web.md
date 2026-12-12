---
type: infrastructure
---
# Web app — shell, health, and server standards

The Next.js app (`apps/web/`) carries three cross-cutting contracts that hold
on every branch, for every feature.

## Navigation and page shell

- Pages fill the viewport with a left sidebar and a main content pane.
- At medium and larger viewport widths, the sidebar occupies one quarter of
  the available width; on smaller screens it stacks above the main pane.
- The sidebar contains Home (`/`), Preferences (`/preferences`), Capture (`/capture`),
  and Analyze (`/analyze`) navigation links, plus the signed-in or signed-out account controls.
- `/preferences` renders the user preferences panel always visible for signed-in
  users in the main content pane (without a hide toggle), with the Check health
  link pinned to the bottom of the left sidebar. Each preference category
  expands a dropdown menu on click to select specific sub-options (`parent:child`
  flag codes). Selecting a main category marks all of its subcategories, or unmarks
  all of them if the entire category is already marked. Unauthenticated visits to
  `/preferences` redirect to `/login`.
- `/capture` renders the photo capture panel and uploaded pictures list for signed-in users in the
  main content pane. Each picture provides a rename option and a red delete button with confirmation.
  Clicking any picture opens a full-sized picture dialog with rename and delete controls.
  Unauthenticated visits to `/capture` redirect to `/login`.
- `/analyze` renders the ingredient analysis and OCR scanning panel for signed-in users in the
  main content pane. Users select a photo from their captures and click Analyze to trigger OCR
  and ingredient processing, displaying the selected picture alongside a dedicated text box
  showing the raw extracted label text and matched ingredient flags. Analyze performs one
  process request and one detail fetch. Parsed captures with unknown ingredients offer
  **Look up unknown ingredients**, replacing it with **Looking up ingredients…** while that
  capture's lookup is in flight. The bodyless lookup POST returns `202` after the claim.
  The screen polls that capture's detail until the lookup is finished and can open another
  capture, Favorites, or Preferences in the meantime. The finished detail updates the
  breakdown, including profile summaries, sources, and regulatory entries with http(s)
  authority links. Dropped tokens remain **Not in encyclopedia** and can be looked up again.
  Captures with only matched or ambiguous items hide the button. A running lookup hides it
  until its 90-second claim window expires locally. There is no automatic lookup.
  `LOOKUP_IN_PROGRESS` hides the button without a failure toast, and lookup failures
  display their error. See [encyclopedia lookup](capture/encyclopedia-lookup.md).
  Unauthenticated visits to `/analyze` redirect to `/login`.

## Ingredient breakdown ordering

The Analyze breakdown orders rows by enabled preference matches, other flagged
ingredients, untagged encyclopedia matches, and remaining tokens. Label order is
preserved within each group; table numbers retain original label positions.
This display-only behavior is defined in [breakdown order](capture/breakdown-order.md).

## Health endpoint

- `GET /api/health` returns `{ status: "ok", db: "ok" }` when the process and
  its database connection are healthy; 503 with `db: "error"` when not.
- **Unauthenticated and dependency-light, forever** — probes must never be
  blocked by the thing they're probing. Deploy probes, uptime checks, and the
  "stop the database and watch" demo all point here.

## Capture endpoints

- `GET /api/captures` returns the list of owned captures for the signed-in user.
- `GET /api/captures/:id` returns details of the owned capture including items and preference flags.
- `POST /api/captures/:id/lookup` claims a parsed capture and returns `202` while the lookup continues in the web process. See [encyclopedia lookup](capture/encyclopedia-lookup.md).
- `GET /api/captures/:id/image` streams the image binary from blob storage with appropriate MIME headers.
- `PATCH /api/captures/:id` renames an owned capture's attachment filename, updating blob storage and the database.
- `DELETE /api/captures/:id` deletes the owned capture and its stored attachment, returning 204.
- All capture endpoints are scoped by the derived current user; foreign or unknown ids return 404.

## Preference endpoints

- `GET /api/preferences` returns `{ preferences: [...], availableFlags: [...] }`
  for the current user, where `preferences` are the user's enabled flags and
  `availableFlags` is the catalog of all known flags. Each flag includes its
  `id`, `code`, `label`, and `categoryScope`.
- `PUT /api/preferences/:flagId` enables a known flag for the current user and
  returns the flag. Repeating the request is safe.
- `DELETE /api/preferences/:flagId` disables a known flag and returns 204.
  Repeating the request is safe.
- An unknown or empty `flagId` returns the standard 404 or 400 error shape.
- Preference queries are always scoped by the derived current user; the client
  never supplies a user id.

## Async honesty (UI standard)

- Every async region has three states: loading (skeleton), empty (with a
  primary action), error (retry card that refetches). Sections stream in their
  own Suspense boundaries — no full-page spinners.
- Quick actions apply optimistically and roll back with an explanatory toast.
- Errors surface; they are never silently swallowed.

## Server entry standard (the ritual)

Every route handler and Server Action, in order:
1. derive identity (see [auth](auth.md)) →
2. validate with the shared Zod schema (`packages/domain`) →
3. query scoped by the derived user →
4. act →
5. map errors →
6. revalidate.

- One error shape everywhere: `{ error: { code, message } }` with
  400 validation / 401 no session / 403 not permitted / 404 absent-or-foreign
  / 409 conflict. Prisma mapped: P2002→409, P2025→404.
- **Foreign resources return 404, not 403** — existence is not confirmed to
  non-owners.
- Raw errors and stack traces never reach a client.

## Verify

- The integration suite exercises one happy + one sad path per endpoint.
- `curl` the health endpoint with the db up and down.

## Key decisions

- [ADR-0012](../adr/0012-google-authjs-sessions.md) — identity is the Google session. `currentUserId()` reads it. Supersedes ADR-0003.
- [ADR-0009](../adr/0009-domain-web-only.md) — schemas/queries live in `packages/domain`.
