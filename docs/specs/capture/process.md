---
type: feature
---
# Processing an uploaded capture reads its label photo and turns the text into matched ingredient lines

## Why

An uploaded photo is only useful once the app knows which ingredients are on
the label. Processing reads the text off the Capture's stored image (or takes
text the client already has) and turns it into an ordered list of
CaptureItems, each matched to a known Ingredient where possible, so flags and
favorites have something to show.

## Where it lives

- `apps/web/app/api/captures/[id]/process/route.ts` — HTTP endpoint, error
  mapping, and wiring the image reader and label cleaner into processing.
- `packages/domain/src/process.ts` — request validation, choosing pasted text
  vs. the image reader, the cleanup fallback, tokenizing,
  normalizing, alias matching, and the Capture/CaptureItem writes.
- `packages/services/src/ocr.ts` — the OCR seam: Azure AI Document
  Intelligence when configured, a fixed sample label otherwise.
- `packages/services/src/storage.ts` — `downloadAttachment` reads the image.
- `packages/services/src/label-cleanup.ts` — the label-cleanup seam: asks a
  language model to turn label text into a list of ingredient names.
- `packages/db/prisma/schema.prisma` — existing Capture, CaptureItem, and
  IngredientAlias persistence contract (no schema change).

## Behavior

`POST /api/captures/:id/process` processes one Capture owned by the current
user. The body is optional JSON `{ "text": string }`: label text the client
already has. When `text` is present it is used as-is and the image is not
read. When `text` is absent, the Capture's image is downloaded from blob
storage and read by OCR.

The route derives identity with `currentUserId()`, validates the body, and
looks the Capture up by `id` **and** the current user. A Capture that does not
exist or belongs to someone else returns `404`.

Only a Capture in status `uploaded` is processed. Any other status returns
`409` and changes nothing.

**Reading the image.** OCR runs synchronously inside the request, before the
Capture is changed. The OCR seam has two modes, chosen by configuration
(see [seams](../seams.md)):

- `OCR_CONNECTION_STRING` set → the image is sent to Azure AI Document
  Intelligence (`prebuilt-read`) and its text is returned.
- unset → the image is still downloaded, but a fixed sample label is returned
  instead of reading it, so local development needs no cloud account.

Line breaks in OCR text are replaced by spaces, because label text wraps
mid-ingredient. All recognized label text is retained, including nutrition facts,
product descriptions, ingredients, and packaging information. No ingredient
heading is required. The parser does not reconstruct words missing from OCR.

If the Capture has no image, the image cannot be downloaded, or OCR fails or
takes longer than 30 seconds, the route returns `502` and the Capture is
**unchanged** — still `uploaded`, so the client can retry or send `text`. If
OCR succeeds but the text yields no ingredients, the route returns `422` and
the Capture is likewise unchanged.

Processing then runs in two steps:

1. **Extract** — the text is saved to `Capture.raw_text` and the status moves
   `uploaded` → `extracted`.
2. **Parse** — the text is split into tokens (see Cleanup), each token is
   matched, and all CaptureItems are inserted together with the status move `extracted` →
   `parsed`, in **one transaction**. A Capture is never left with some items
   written.

If either step fails unexpectedly, the Capture is marked `failed` and the route
returns `500`. A failed Capture keeps whatever `raw_text` was saved and has no
CaptureItems.

**Cleanup.** When a language model is configured (`LLM_BASE_URL`, with
`OPENAI_API_KEY` and `LLM_MODEL`), the text is sent to it first. The model
replies with one line: the label's ingredient names in label order, separated
by commas, with OCR misreads fixed (`Butt3r` → `Butter`), multi-word names
kept together, bracketed sub-ingredients listed as their own names
(`Fragrance (Parfum, Limonene)` → `Fragrance, Parfum, Limonene`;
`Artificial food coloring (Red 40, Blue #1)` → `Artificial food coloring, Red 40, Blue #1`;
`dough conditioners (sodium stearoyl lactylate, DATEM, ascorbic acid)` → `dough conditioners, sodium stearoyl lactylate, DATEM, ascorbic acid`),
notes surrounding an ingredient removed (`salt (manufactured on shared equipment with milk)` → `salt`;
a phrase that uses `contains` removed, then each remaining name kept only when it is a new ingredient: `Contains 2% or less of: yeast, soybean oil` → `yeast, soybean oil`;
after `wheat flour`, `Contains: wheat flour, milk` keeps `milk` and drops the repeat;
`May contain peanuts` and `Contains a bioengineered food ingredient` dropped;
a bare `Manufactured on equipment that also processes soy` dropped), and anything
that is not an ingredient dropped (brand names, "may contain" warnings, net
weight). Cleanup runs before the Capture's status is claimed, on pasted text
and OCR text alike; OCR text has already had its line breaks and
pre-`Ingredients:` text removed.

If the reply contains a colon, everything up to and including its last colon
is dropped, so a lead-in such as `Here are the ingredients:` never becomes an
item. The reply is tokenized as below. The prompt tells the model never to add an
ingredient that is not on the label; no code yet checks the reply against the
original text (see Out of scope).

If no model is configured, the model errors, times out (20 seconds), is rate
limited (`429`), replies with nothing, or the reply tokenizes to nothing, the
original text is tokenized as below instead. Cleanup never fails a request
and never changes the Capture's status.

The model only splits and spells. It never decides whether an ingredient is
matched, safe, or flagged; matching and everything after it reads the
database.

**Tokenizing.** Text up to and including the first `Ingredients:` label is
dropped. The text is split on commas, semicolons, and line breaks. A matched
parenthesis or bracket group is then opened: the name before the group and
each name inside it, including a nested group, become their own tokens.
`Fragrance (Parfum, Limonene)` is three tokens. `dough conditioners (sodium stearoyl lactylate, DATEM, ascorbic acid)` is four.
An unmatched bracket does not swallow later ingredients. A note that is not an
ingredient is removed. `manufactured on ...`, `processed on ...`, `produced on ...`,
and `made on ...` are dropped. A phrase that uses `contains` or `contain` is removed. Each name that remains is kept when it is a new ingredient, and dropped when it repeats an ingredient already emitted or when it is not an ingredient. `May contain` is a precaution, so nothing after it is kept. `salt (manufactured on shared equipment with milk)` is `salt`.
`Contains 2% or less of: yeast, soybean oil` is `yeast` and `soybean oil`.
`wheat flour, Contains: wheat flour, milk` is `wheat flour` and `milk`.
`Contains a bioengineered food ingredient` leaves no token.
Tokens are trimmed, a trailing period is dropped, and empty tokens are discarded.

`raw_token` is the token as parsed: the cleaned name when cleanup ran, the
original spelling otherwise. `Capture.raw_text` always keeps the uncleaned
text. `sort_order` is the token's 0-based position.

**Normalizing.** A token is lowercased, ASCII-folded (accents removed),
punctuation is removed, and runs of whitespace collapse to one space — the same
form stored in `IngredientAlias.normalized`.

**Matching.** The normalized token is compared exactly against
`IngredientAlias.normalized`, counting distinct ingredients:

- exactly one ingredient → `matched`, `ingredient_id` set;
- two or more ingredients → `ambiguous`, `ingredient_id` null;
- none → `unknown`, `ingredient_id` null.

Matching uses one alias query for the whole capture, not one per token.

A successful response is `200` with:

```json
{
  "capture": { "id": "…", "status": "parsed" },
  "items": [
    { "sortOrder": 0, "rawToken": "Water", "ingredientId": null, "matchStatus": "unknown" },
    { "sortOrder": 1, "rawToken": "Parfum", "ingredientId": "ing-fragrance", "matchStatus": "matched" }
  ]
}
```

The Analyze UI offers optional pasted label text while a capture is uploaded,
including nutrition facts as well as ingredients.
For processed captures, `Refresh Results` reads saved results without submitting
another process request. Existing captures remain immutable; upload a new photo
to analyze it again with updated parsing. The original extracted-text panel and
ingredient breakdown structure are unchanged.

## Examples

| State / input | Behavior |
|---|---|
| Own `uploaded` Capture, no body, OCR configured | Image is read by Document Intelligence; `200`, status `parsed`, items from the label. |
| Own `uploaded` Capture, no body, OCR not configured | Image is downloaded; sample label text is used; `200`, status `parsed`. |
| Own `uploaded` Capture, `text: "Water, Wheat, Parfum"` | Image is not read. Three items in order: `unknown`, `matched` (wheat), `matched` (fragrance). |
| OCR text `"Acme Shampoo\nIngredients: Water, Sodium Laureth\nSulfate."` | Three items: `Acme Shampoo`, `Water`, `Sodium Laureth Sulfate`. |
| `text: "Ingredients: Coconut Oil; Crème."` | Two items: `Coconut Oil` → `matched`; `Crème` normalizes to `creme` → `unknown`. |
| `text: "Fragrance (Parfum, Limonene)"`, no model configured | Three items: `Fragrance`, `Parfum`, `Limonene`, each matched on its own. |
| `text: "dough conditioners (sodium stearoyl lactylate, DATEM), salt (manufactured on shared equipment with milk). Contains 2% or less of: yeast. Manufactured on equipment that also processes soy."` | Five items: `dough conditioners`, `sodium stearoyl lactylate`, `DATEM`, `salt`, `yeast`. The facility notes are gone. |
| `text: "Wheat flour, Contains: wheat flour, milk. May contain peanuts. Contains a bioengineered food ingredient."` | Two items: `Wheat flour`, `milk`. The repeated flour, the precaution, and the bioengineered statement are gone. |
| `text: "Fragrance (Parfum, Limonene)"`, model configured | Three items: `Fragrance`, `Parfum`, `Limonene`, each matched on its own. |
| `text: "Artificial food coloring (Red 40, Blue #1)"`, model configured | Three items: `Artificial food coloring`, `Red 40`, `Blue #1`. `Blue #1` normalizes to `blue 1`. |
| Model configured, `text: "Brand X Lotion INGREDIENTS: Aqua, Shea Butt3r; Parfum. Keep out of reach of children."` | Three items: `Aqua`, `Shea Butter`, `Parfum`. |
| Model configured, `text` contains `Vitamin B12` | `Vitamin B12` is kept as written. |
| Token whose normalized form is an alias of two ingredients | `ambiguous`, `ingredient_id` null. |
| `text` is not a string, is blank, tokenizes to nothing, or exceeds 10,000 characters | `400` `INVALID_PROCESS_REQUEST`; Capture unchanged. |
| No `text`; Capture has no image, blob is missing, or OCR errors/times out | `502` `TEXT_EXTRACTION_FAILED`; Capture still `uploaded`. |
| No `text`; OCR returns blank text or no readable tokens | `422` `NO_INGREDIENTS_FOUND`; Capture still `uploaded`, no items or raw text saved. Message suggests a clearer photo or pasted label text. |
| OCR contains nutrition facts without an ingredient heading | `200`, text is tokenized and stored; unresolved entries are unknown. |
| `Ingredients: [Water, Wheat, Parfum` | Three separate items despite the unmatched bracket. |
| `Ingredients Water, Glycerin. Bottled under the authority of Example, Inc.` | Four items: Water, Glycerin, bottler text, Inc. No label section is discarded. |
| Capture already `parsed`, `extracted`, or `failed` | `409` `CAPTURE_NOT_PROCESSABLE`; Capture unchanged; image not read. |
| Capture id unknown or owned by another user | `404` `CAPTURE_NOT_FOUND`; image not read. |
| Auth identity is missing | `401` `UNAUTHENTICATED`. |
| Database fails while writing items | Status `failed`, no CaptureItems, `500` `CAPTURE_PROCESS_FAILED`. |
| Model configured, `text: "INGREDIENTS Water Whe4t Parfum Coconut 0il\nMay contain nuts. Net wt 50 ml"` | Four items: `Water` → `unknown`, `Wheat`, `Parfum`, `Coconut Oil` → `matched`. `raw_text` keeps the original. |
| Model configured but unreachable, slow, rate limited (`429`), or replies with nothing | Text is tokenized as if no model were configured; `200`. |
| `LLM_BASE_URL` unset | Text is tokenized directly; no network call. |

## Verify

- `pnpm exec vitest run tests/unit/ingredient-text.test.ts tests/integration/process.test.ts` covers the parser and route regressions; `pnpm test` runs service tests. `tests/integration/process.test.ts` covers the happy path with
  pasted text and with the image reader, ambiguous and unknown matches, the
  OCR text cleanup, 400, 404 (foreign), 409, 422, and 502 with the Capture
  left `uploaded`. `packages/services` unit tests cover the OCR seam's mode
  selection and connection-string parsing.
- `pnpm typecheck` and `pnpm build`.
- With `pnpm dev` running and the database seeded, upload a label photo with
  `POST /api/capture`, then:

  ```bash
  curl -X POST http://localhost:3000/api/captures/<captureId>/process
  ```

  Without `OCR_CONNECTION_STRING`, confirm `200` and items from the sample
  label. With it set to a real Document Intelligence resource, confirm the
  items match the photo. Stop Azurite and process a fresh Capture: confirm
  `502` and that the Capture is still `uploaded`.
- `pnpm test` — `packages/services/tests/label-cleanup.test.ts` covers the
  request shape (model, bearer key when set, no call when unset), `429`,
  thrown-request, empty-reply, and lead-in handling with `fetch` stubbed;
  `tests/integration/process.test.ts` covers cleaned tokens, `raw_text`
  keeping the original, and fallback when the cleaner throws or replies
  blank. Tests never call the real model.
- Cleanup drill: set `LLM_BASE_URL` to the Classroom AI URL ending in `/v1`,
  `OPENAI_API_KEY` to the team key, and `LLM_MODEL=generate` in `apps/web/.env.local`; restart
  `pnpm dev`, upload a capture, and process it with the lotion text from
  Examples, at least 5 seconds apart. Confirm `Aqua`, `Shea Butter`, and
  `Parfum`, and that `raw_text` keeps `Butt3r`. Unset `LLM_BASE_URL`, process
  another capture with the same text, and confirm `200` with the tokenizer's
  output.

## Constraints & decisions

- **One OCR engine behind one seam.** Azure AI Document Intelligence in
  production, a fixed sample locally, switched by one env var. The route and
  domain never name the vendor. See
  [ADR-0012](../../adr/0012-ocr-seam.md).
- **Pasted text wins.** When `text` is sent, OCR never runs. This keeps a path
  that works when OCR is weak, and lets a future on-device OCR client send
  text without a second server extractor.
- **OCR failure does not consume the Capture.** Extraction happens before the
  status claim, so a `502` or `422` leaves the Capture `uploaded` for a retry.
  Only failures after text is saved mark it `failed`.
- **Processing runs once.** Only `uploaded` captures are processed, so a
  Capture is an immutable snapshot (see [data model](../phases/data-model.md)).
  Re-processing a `failed` Capture is not supported yet.
- **Synchronous.** OCR (30-second budget) and cleanup (20-second budget) run
  in the request, not on the worker queue; the worker cannot import
  `packages/domain` ([ADR-0009](../../adr/0009-domain-web-only.md)). A
  request can therefore take up to about 50 seconds.
- **Exact matching only.** Typo tolerance with `pg_trgm` is a later change;
  without cleanup, OCR misreads show as `unknown`.
- The 10,000-character limit applies to pasted `text`; OCR text is bounded by
  the 5 MB image limit of [upload](upload.md).
- **Cleanup is optional.** The model is a seam with a pass-through stand-in,
  and any failure falls back to the tokenizer. See
  [ADR-0014](../../adr/0014-llm-label-cleanup.md).

## Out of scope

Image preprocessing (rotation, cropping); on-device OCR; queueing or
retrying cleanup after a `429`; a code check that drops cleaned names not
close to words in the original text (a later change); reading the image with a vision model; any model
judgment about safety, flags, or regulatory status; fuzzy or typo-tolerant
matching; resolving `ambiguous` items; overlaying preference flags on items;
listing or reading CaptureItems; re-processing; a web page for upload and
processing; and the upload itself
([upload](upload.md)).
