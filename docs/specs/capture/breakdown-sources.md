---
type: feature
---
# Ingredient breakdown supplements descriptions with cited claims

## Why
Users can read sourced details alongside an ingredient's general description
and open the source for each detail.

## Where it lives
- `apps/web/components/analyze-panel.tsx`: ingredient detail type, breakdown heading, and supplementary claims beneath each ingredient description.
- `apps/web/components/ingredient-sources.tsx`: citation rendering, enum labels, and source URL presentation.
- `packages/domain/src/capture-read.ts`: existing evidence response and citation ordering, consumed without changes.
- `apps/migrate/src/catalog/evidence.ts`: existing catalog citations used in the examples and manual verification.

## Behavior
Each linked ingredient in the Analyze breakdown retains its existing one-line
profile description. When it has evidence, the claims appear directly beneath
that description as supplementary information, without a separate **Sources**
heading. Each claim is immediately followed by its own source information,
so the source is visibly associated with that claim. A missing profile does
not hide the claims; they then appear beneath the ingredient's display name.

An ingredient with no evidence has no supplementary claim list, Sources
heading, empty-state message, or additional container or spacing. Its display
name and any profile description remain visible.

Each evidence row produces one claim and citation pair, in the order returned
by capture read: publication date descending, undated rows last, then summary
ascending. Entries are neither grouped by kind nor deduplicated by publisher
or URL.

Each entry contains two text blocks, with natural wrapping at the available
width and no truncation or line clamping:

1. `{Kind} — {summary}`, showing the entire `Evidence.summary` as stored.
2. `{Strength} · {publisher} · {year} · {host}`.

| Stored `claimType` | Kind |
|---|---|
| `safety` | Safety |
| `function` | Use |
| `controversy` | Controversy |

Strength is each citation's stored `Evidence.strength` value, whose type is
`EvidenceStrength`, with only its first letter capitalized. It is not replaced
with a source-category label or inferred from its publisher, kind, summary,
or the ingredient's flags.

| Stored `strength` | Shown strength |
|---|---|
| `strong` | Strong |
| `moderate` | Moderate |
| `limited` | Limited |

Only the publisher name is the link, with the citation's full stored
`sourceUrl` as its destination, preserving its path, query, and fragment.
The destination is the recorded source page or document, not a URL rebuilt
from the publisher or displayed host. A link goes to a specific passage only
when the stored URL already identifies it; the UI adds no passage anchors.
If a stored URL is malformed or does not use HTTP or HTTPS, the citation
remains visible with a plain-text publisher and no host or link.
The host is the URL's hostname without a leading `www.`, scheme, port, path,
query, or fragment. Other subdomains remain: `cdn.who.int` stays
`cdn.who.int`. The year is the calendar year of `publishedOn`, taken from
the API's calendar-date string without local-time conversion. When
`publishedOn` is null, the year and its separator are omitted.

The **Ingredient Breakdown** heading retains its original blurb:
**Matched against your encyclopedia and dietary preferences.**
The blurb has 0.75rem of space above it. No additional source-strength
explanation or legend appears under the heading.

An item with `ingredient: null` retains its existing **Not in encyclopedia**
state and has no supplementary claims.

The existing capture access rules apply: signed-out users cannot access
Analyze; foreign or unknown capture IDs return 404 through the existing read
endpoint. This display performs no writes and adds no requests.

## Examples
| State / input | Observable behavior |
|---|---|
| Wheat with its existing undated safety citation | `Safety — Gluten proteins in wheat may cause adverse health effects in people with celiac disease.` followed by `Strong · U.S. Food and Drug Administration · ecfr.gov`; the publisher links to the stored eCFR URL. |
| Aspartame with its two existing citations | The full 2023 Controversy entry appears before the full 2013 Safety entry, preserving capture-read order; publishers link to the stored WHO and EFSA URLs respectively. |
| Sucralose's existing `function` citation | Kind is `Use`, strength is `Strong`, and no year is shown. |
| Citation with `moderate` or `limited` strength | Strength is `Moderate` or `Limited` respectively, regardless of claim kind. |
| Agave syrup with no evidence rows | Only its display name and profile description appear in the match cell; no Sources heading, claim list, or empty-state message. |
| Linked ingredient without a profile but with evidence | Its claims and their respective citations appear below its display name. |
| Unresolved label token | `Not in encyclopedia`, with no supplementary claims or source-empty message. |
| Narrow viewport or long summary | Both text blocks wrap naturally; the full summary and publisher remain readable. |
| Foreign or unknown capture ID | Existing 404 response; no ingredient sources are exposed. |

## Verify
Run `pnpm test`, `pnpm test:integration --maxWorkers=2`, `pnpm typecheck`,
and `pnpm build`. Limiting root test workers reduces contention during
embedded-database initialization.
The existing upload integration test uses local Azurite; start it with
`pnpm exec azurite --silent --skipApiVersionCheck --location /tmp/ingredia-sources-azurite`
when no local instance is running.

On Analyze, inspect a parsed capture containing wheat, aspartame, sucralose,
agave syrup, and an unresolved token. Confirm the examples above, the original
blurb with 0.75rem of space below the breakdown heading, no added source-strength
explanation or legend, and unchanged row ordering, original label numbers,
flags, and preference alerts.
Confirm that no match cell has a Sources heading or a `No source on file.`
message. For wheat, confirm the general description comes first, then the
safety claim with its FDA citation immediately below it. For agave syrup,
confirm the match cell contains only its name and profile description, with
no empty supplementary container or added spacing.
At a narrow viewport, confirm long summaries and publisher names wrap without
clipping, and scroll the table to reach all columns.
Use the keyboard to focus each publisher link, check its visible focus state,
and activate it to confirm the full stored source URL is its destination,
including any path, query, and fragment. Inspect linked ingredients without
profiles and citations of all three strengths using local response fixtures;
confirm supplementary claims do not depend on profile presence and each enum
appears with only its first letter capitalized.

## Constraints & decisions
- This is a presentation change using the existing [capture-read contract](read.md)
  and [evidence model](../encyclopedia/evidence-and-regulatory.md). It needs no
  schema, migration, API, catalog-content, or dependency changes.
- Strength labels preserve the stored enum's terminology and its
  [documented definitions](../encyclopedia/evidence-and-regulatory.md),
  including systematic reviews under `strong`.
  Source strength describes the source, not whether a claim says an ingredient
  is safe or unsafe; the UI does not assign or recalculate strength.
- Supplementary claims use `Evidence`, not `RegulatoryStatus`. Regulatory rows
  have no strength and describe jurisdiction-specific legal status.
- A citation supports its accompanying `Evidence.summary` claim. Evidence
  belongs to the ingredient, without an explicit relationship to statements
  in `IngredientProfile.summary`; the UI does not present it as sourcing the
  entire general description or rewrite that description from the claims.
- Citations are current ingredient catalog content, not snapshots stored on
  the capture. `sourceQuote` remains internal and is never displayed.
- Two lines means two text blocks; fixed physical lines would truncate long
  summaries or make narrow layouts unreadable. The table scrolls horizontally
  when necessary so all columns remain accessible on narrow screens.

## Out of scope
Regulatory-status UI, citation editing, catalog expansion, source fetching,
safety scores, new filters, and changes to [breakdown ordering](breakdown-order.md),
matching, preferences, or capture processing.
