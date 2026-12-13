// Encyclopedia lookup: claim a parsed capture, link aliases the scan missed,
// and store model proposals whose citation quotes are on the fetched page.
// Contract: docs/specs/capture/encyclopedia-lookup.md.
import { prisma } from "@project/db";
import { log } from "@project/log";
import { normalize } from "./process";

export const MODEL_FLOOR_MS = 45_000;
export const MODEL_PER_TOKEN_MS = 5_000;
export const MODEL_ABORT_CAP_MS = 90_000;
export const MODEL_RETRY_WAIT_MS = 10_000;
export const CITATION_SLACK_MS = 20_000;

// Abort for one model call. One token keeps today's 45 seconds. Each further
// token adds 5 seconds, and the abort stops growing at 10 tokens.
export function abortMs(tokenCount: number): number {
  const extra = Math.max(tokenCount - 1, 0);
  return Math.min(MODEL_ABORT_CAP_MS, MODEL_FLOOR_MS + MODEL_PER_TOKEN_MS * extra);
}

// Window reserved at claim time: two calls, each with one 429 retry, then
// citation downloads. Zero tokens means alias linking only.
export function reclaimMs(tokenCount: number): number {
  if (tokenCount <= 0) return 15_000;
  const abort = abortMs(tokenCount);
  return 2 * (abort + MODEL_RETRY_WAIT_MS + abort) + CITATION_SLACK_MS;
}

export const LOOKUP_RECLAIM_CAP_MS = reclaimMs(10);

const ORIGINS = ["plant", "synthetic", "animal", "mineral", "mixed"] as const;
const CLAIMS = ["safety", "function", "controversy"] as const;

type OriginSummary = (typeof ORIGINS)[number];
type ClaimType = (typeof CLAIMS)[number];

const STRONG_PUBLISHERS = new Set([
  "u.s. food and drug administration",
  "fda",
  "european food safety authority",
  "efsa",
  "world health organization",
  "who",
  "european medicines agency",
  "ema",
  "health canada",
  "codex alimentarius commission",
  "jecfa",
]);

export type EncyclopediaProfileModel = (
  tokens: string[],
  catalog: { code: string; label: string }[],
  timeoutMs: number,
) => Promise<unknown[] | null>;
export type EncyclopediaClaimsModel = (
  tokens: { token: string; displayName: string }[],
  timeoutMs: number,
) => Promise<unknown[] | null>;
export type CitationPageDownload = { text: string } | { redirectTo: string };
export type CitationPageDownloader = (url: string) => Promise<CitationPageDownload | null>;

export class LookupError extends Error {
  constructor(
    readonly code: "CAPTURE_NOT_FOUND" | "CAPTURE_NOT_PARSED" | "LOOKUP_IN_PROGRESS",
    readonly status: 404 | 409,
    message: string,
  ) {
    super(message);
    this.name = "LookupError";
  }
}

class LookupItemChanged extends Error {
  constructor() {
    super("capture item was not unknown");
    this.name = "LookupItemChanged";
  }
}

type UnknownItem = { sortOrder: number; rawToken: string; ingredientId: string | null };

type PreviewLink = { ingredientId: string; displayName: string };

type EvidenceProposal = {
  claimType: ClaimType;
  summary: string;
  publisher: string;
  url: string;
};

type RegulatoryProposal = {
  jurisdiction: string;
  statusText: string;
  authority: string;
  url: string;
};

type CatalogFlag = {
  id: string;
  code: string;
  label: string;
  categoryScope: string | null;
};

type ShapedProfile = {
  token: string;
  displayName: string;
  originSummary: OriginSummary;
  manufacturerUse: string;
  profileSummary: string;
  flags: unknown;
};

type ShapedClaims = {
  token: string;
  evidence: EvidenceProposal;
  regulatory: RegulatoryProposal | null;
};

function nonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isOrigin(value: unknown): value is OriginSummary {
  return typeof value === "string" && (ORIGINS as readonly string[]).includes(value);
}

function isClaim(value: unknown): value is ClaimType {
  return typeof value === "string" && (CLAIMS as readonly string[]).includes(value);
}

function collapsedCitationText(value: string): string {
  return value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function quoteOnPage(page: string | null, quote: string): boolean {
  if (page === null) return false;
  const needle = collapsedCitationText(quote);
  if (!needle) return false;
  return collapsedCitationText(page).includes(needle);
}

const QUOTE_MAX_CHARS = 400;

function namesIngredient(text: string, names: string[]): boolean {
  const haystack = text.toLowerCase();
  return names.some((name) => haystack.includes(name.toLowerCase()));
}

// A long sentence is cut to a window that still contains the earliest name.
function clipAroundName(sentence: string, names: string[]): string | null {
  const haystack = sentence.toLowerCase();
  let at = -1;
  let length = 0;
  for (const name of names) {
    const found = haystack.indexOf(name.toLowerCase());
    if (found >= 0 && (at < 0 || found < at)) {
      at = found;
      length = name.length;
    }
  }
  if (at < 0) return null;
  let start = Math.max(0, at - Math.floor((QUOTE_MAX_CHARS - Math.min(length, QUOTE_MAX_CHARS)) / 2));
  let end = Math.min(sentence.length, start + QUOTE_MAX_CHARS);
  if (end - start < QUOTE_MAX_CHARS) start = Math.max(0, end - QUOTE_MAX_CHARS);
  if (start > 0) {
    const space = sentence.indexOf(" ", start);
    if (space >= 0 && space < at) start = space + 1;
  }
  if (end < sentence.length) {
    const space = sentence.lastIndexOf(" ", end);
    if (space > at) end = space;
  }
  const quote = sentence.slice(start, end).trim();
  if (quote && quote.length <= QUOTE_MAX_CHARS && namesIngredient(quote, names)) return quote;
  const tight = sentence.slice(at, Math.min(sentence.length, at + QUOTE_MAX_CHARS)).trim();
  return tight && namesIngredient(tight, names) ? tight : null;
}

// The first sentence, tags removed and whitespace collapsed, that contains the
// label token or the display name. Matching is case-insensitive. The returned
// text keeps the page's own characters.
function quoteFromPage(page: string | null, names: string[]): string | null {
  if (page === null) return null;
  const collapsed = collapsedCitationText(page);
  const needles = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  if (!collapsed || needles.length === 0) return null;
  for (const part of collapsed.split(/(?<=[.!?])\s+/)) {
    const sentence = part.trim();
    if (!sentence || !namesIngredient(sentence, needles)) continue;
    const quote = sentence.length <= QUOTE_MAX_CHARS ? sentence : clipAroundName(sentence, needles);
    if (quote && collapsed.includes(quote)) return quote;
  }
  return null;
}

function strengthFor(publisher: string): "strong" | "moderate" | "limited" {
  const folded = publisher.trim().toLowerCase();
  if (STRONG_PUBLISHERS.has(folded)) return "strong";
  if (/\bjournal\b/.test(folded)) return "moderate";
  return "limited";
}

function slugFromDisplayName(displayName: string): string | null {
  const normalized = normalize(displayName);
  if (!normalized) return null;
  return normalized.replace(/ /g, "-");
}

function utcCalendarDate(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if ("code" in error && (error as { code: unknown }).code === "P2002") return true;
  const message = error instanceof Error ? error.message : "";
  return message.includes("Unique constraint") || message.includes("duplicate key");
}

function parseV4(host: string): [number, number, number, number] | null {
  if (!/^\d+(\.\d+){0,3}$/.test(host)) return null;
  if (/^\d+$/.test(host)) {
    const value = Number(host);
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) return null;
    return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  }
  const parts = host.split(".");
  if (parts.some((part) => part.length > 1 && part.startsWith("0"))) return null;
  const nums = parts.map((part) => Number(part));
  if (nums.some((num) => num > 255)) return null;
  if (parts.length === 4) return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
  if (parts.length === 3) return [nums[0]!, nums[1]!, 0, nums[2]!];
  if (parts.length === 2) return [nums[0]!, 0, 0, nums[1]!];
  return [nums[0]!, 0, 0, 0];
}

function isPrivateOctets(first: number, second: number): boolean {
  if (first === 0 || first === 10 || first === 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  return false;
}

function isPrivateAddress(host: string): boolean {
  const mapped = host.startsWith("::ffff:") ? host.slice("::ffff:".length) : null;
  const v4 = parseV4(mapped ?? host);
  if (v4) return isPrivateOctets(v4[0], v4[1]);
  if (!host.includes(":")) return false;
  if (host === "::" || host === "::1") return true;
  const head = host.split("%")[0]?.split(":")[0] ?? "";
  if (/^fe[89ab][0-9a-f]{0,2}$/.test(head)) return true;
  if (/^f[cd][0-9a-f]{0,2}$/.test(head)) return true;
  return false;
}

// Scheme, credentials, and address checks happen before the injected download.
export function citationUrlAllowed(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return false;
  if (host.endsWith(".local")) return false;
  if (host === "metadata.google.internal" || host.endsWith(".metadata.google.internal")) return false;
  if (/^\d+(\.\d+){0,3}$/.test(host) && !parseV4(host)) return false;
  if (isPrivateAddress(host)) return false;
  return true;
}

function shapeEvidence(value: unknown): EvidenceProposal | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const summary = nonEmpty(row.summary);
  const publisher = nonEmpty(row.publisher);
  const url = nonEmpty(row.url);
  if (!isClaim(row.claimType) || !summary || !publisher || !url) return null;
  return { claimType: row.claimType, summary, publisher, url };
}

function shapeRegulatory(value: unknown): RegulatoryProposal | null {
  if (value == null || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const jurisdiction = typeof row.jurisdiction === "string" ? row.jurisdiction.trim() : "";
  const statusText = nonEmpty(row.statusText);
  const authority = nonEmpty(row.authority);
  const url = nonEmpty(row.url);
  if (!/^[A-Z]{2,8}$/.test(jurisdiction) || !statusText || !authority || !url) return null;
  return { jurisdiction, statusText, authority, url };
}

function shapeProfile(value: unknown): ShapedProfile | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const token = nonEmpty(row.token);
  const displayName = nonEmpty(row.displayName);
  const manufacturerUse = nonEmpty(row.manufacturerUse);
  const profileSummary = nonEmpty(row.profileSummary);
  if (!token || !displayName || !isOrigin(row.originSummary) || !manufacturerUse || !profileSummary) {
    return null;
  }
  return {
    token,
    displayName,
    originSummary: row.originSummary,
    manufacturerUse,
    profileSummary,
    flags: row.flags,
  };
}

function shapeClaims(value: unknown): ShapedClaims | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const token = nonEmpty(row.token);
  const evidence = shapeEvidence(row.evidence);
  if (!token || !evidence) return null;
  return { token, evidence, regulatory: shapeRegulatory(row.regulatory) };
}

// A flag never drops the ingredient. Unknown codes are ignored, and a kept
// child code also keeps the catalog parent before the first colon.
function keptCatalogFlags(value: unknown, catalog: CatalogFlag[]): CatalogFlag[] {
  if (!Array.isArray(value)) return [];
  const byCode = new Map(catalog.map((flag) => [flag.code, flag]));
  const kept = new Map<string, CatalogFlag>();
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const flag = byCode.get(entry.trim());
    if (flag) kept.set(flag.code, flag);
  }
  for (const flag of [...kept.values()]) {
    const colon = flag.code.indexOf(":");
    if (colon <= 0) continue;
    const parent = byCode.get(flag.code.slice(0, colon));
    if (parent) kept.set(parent.code, parent);
  }
  return [...kept.values()];
}

async function aliasIds(normalized: string[]): Promise<Map<string, Set<string>>> {
  const lookup = [...new Set(normalized.filter(Boolean))];
  const map = new Map<string, Set<string>>();
  if (lookup.length === 0) return map;
  const aliases = await prisma.ingredientAlias.findMany({
    where: { normalized: { in: lookup } },
    select: { normalized: true, ingredientId: true },
  });
  for (const alias of aliases) {
    const ids = map.get(alias.normalized) ?? new Set<string>();
    ids.add(alias.ingredientId);
    map.set(alias.normalized, ids);
  }
  return map;
}

// A slug with an alias is a published encyclopedia row. A slug with none is a
// preview this capture can share. Returns null when the item cannot be linked.
async function linkOpenSlug(
  captureId: string,
  item: UnknownItem,
  slug: string,
): Promise<PreviewLink | "published" | null> {
  const existing = await prisma.ingredient.findUnique({
    where: { slug },
    select: {
      id: true,
      displayName: true,
      aliases: { select: { ingredientId: true }, take: 1 },
    },
  });
  if (!existing) return null;
  if (existing.aliases.length > 0) return "published";
  const updated = await prisma.captureItem.updateMany({
    where: { captureId, sortOrder: item.sortOrder, matchStatus: "unknown", ingredientId: null },
    data: { ingredientId: existing.id, matchStatus: "matched" },
  });
  if (updated.count === 1) return { ingredientId: existing.id, displayName: existing.displayName };
  const current = await prisma.captureItem.findUnique({
    where: { captureId_sortOrder: { captureId, sortOrder: item.sortOrder } },
    select: { ingredientId: true, matchStatus: true },
  });
  if (current?.ingredientId !== existing.id) return null;
  if (current.matchStatus === "unknown") {
    await prisma.captureItem.updateMany({
      where: { captureId, sortOrder: item.sortOrder, matchStatus: "unknown", ingredientId: existing.id },
      data: { matchStatus: "matched" },
    });
  }
  if (current.matchStatus === "unknown" || current.matchStatus === "matched") {
    return { ingredientId: existing.id, displayName: existing.displayName };
  }
  return null;
}

async function writePreview(
  captureId: string,
  item: UnknownItem,
  profile: ShapedProfile,
  flags: CatalogFlag[],
): Promise<PreviewLink | null> {
  const slug = slugFromDisplayName(profile.displayName);
  if (!slug || !normalize(item.rawToken)) return null;
  const open = await linkOpenSlug(captureId, item, slug);
  if (open === "published") return null;
  if (open) return open;

  try {
    return await prisma.$transaction(async (tx) => {
      const ingredient = await tx.ingredient.create({
        data: {
          slug,
          displayName: profile.displayName,
          profile: {
            create: {
              originSummary: profile.originSummary,
              manufacturerUse: profile.manufacturerUse,
              summary: profile.profileSummary,
            },
          },
          ...(flags.length > 0
            ? {
                flags: {
                  create: flags.map((flag) => ({
                    flagId: flag.id,
                    productCategory: flag.categoryScope,
                  })),
                },
              }
            : {}),
        },
      });
      const updated = await tx.captureItem.updateMany({
        where: { captureId, sortOrder: item.sortOrder, matchStatus: "unknown", ingredientId: null },
        data: { ingredientId: ingredient.id, matchStatus: "matched" },
      });
      if (updated.count !== 1) throw new LookupItemChanged();
      return { ingredientId: ingredient.id, displayName: profile.displayName };
    });
  } catch (error) {
    if (error instanceof LookupItemChanged) return null;
    if (!isUniqueViolation(error)) throw error;
    const again = await linkOpenSlug(captureId, item, slug);
    return again && again !== "published" ? again : null;
  }
}

async function promotePreview(
  captureId: string,
  item: UnknownItem,
  ingredientId: string,
  evidence: EvidenceProposal & { quote: string },
  regulatory: (RegulatoryProposal & { quote: string }) | null,
  now: Date,
): Promise<boolean> {
  const normalized = normalize(item.rawToken);
  if (!normalized) return false;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.ingredientAlias.create({
        data: { ingredientId, name: item.rawToken, nameType: "common", normalized },
      });
      await tx.evidence.create({
        data: {
          ingredientId,
          claimType: evidence.claimType,
          summary: evidence.summary,
          sourceQuote: evidence.quote,
          sourceUrl: evidence.url,
          publisher: evidence.publisher,
          strength: strengthFor(evidence.publisher),
          publishedOn: null,
        },
      });
      if (regulatory) {
        await tx.regulatoryStatus.create({
          data: {
            ingredientId,
            jurisdiction: regulatory.jurisdiction,
            statusText: regulatory.statusText,
            authority: regulatory.authority,
            sourceUrl: regulatory.url,
            sourceQuote: regulatory.quote,
            asOfDate: utcCalendarDate(now),
          },
        });
      }
      const updated = await tx.captureItem.updateMany({
        where: {
          captureId,
          sortOrder: item.sortOrder,
          ingredientId,
          matchStatus: { in: ["unknown", "matched"] },
        },
        data: { matchStatus: "matched" },
      });
      if (updated.count !== 1) throw new LookupItemChanged();
    });
    return true;
  } catch (error) {
    if (error instanceof LookupItemChanged || isUniqueViolation(error)) return false;
    throw error;
  }
}

async function tokensAwaitingModel(items: { rawToken: string }[]): Promise<number> {
  const byAlias = await aliasIds(items.map((item) => normalize(item.rawToken)));
  let count = 0;
  for (const item of items) {
    const ids = byAlias.get(normalize(item.rawToken));
    if (!ids || ids.size === 0) count += 1;
  }
  return count;
}

// Parsed, owned by the caller, and either not running or past its deadline.
// A lost race returns null. The deadline is stored on the claim.
export async function claimEncyclopediaLookup(
  captureId: string,
  userId: string,
  now = new Date(),
): Promise<Date | null> {
  const capAgo = new Date(now.getTime() - LOOKUP_RECLAIM_CAP_MS);
  const claimable = {
    id: captureId,
    userId,
    status: "parsed" as const,
    OR: [
      { lookupStatus: { not: "running" as const } },
      { lookupDeadlineAt: { lte: now } },
      {
        lookupDeadlineAt: null,
        OR: [
          { lookupStartedAt: null },
          { lookupStartedAt: { lte: capAgo } },
        ],
      },
    ],
  };
  const capture = await prisma.capture.findFirst({
    where: claimable,
    select: { items: { where: awaitingLookup, select: { rawToken: true } } },
  });
  if (!capture) return null;
  const deadline = new Date(now.getTime() + reclaimMs(await tokensAwaitingModel(capture.items)));
  const claimed = await prisma.capture.updateMany({
    where: claimable,
    data: { lookupStatus: "running", lookupStartedAt: now, lookupDeadlineAt: deadline },
  });
  return claimed.count > 0 ? deadline : null;
}

// One redirect. The Location URL is checked here, before the second download.
// A second redirect is not followed.
async function openCitation(
  url: string,
  download: CitationPageDownloader,
): Promise<{ url: string; text: string } | null> {
  const first = await download(url);
  if (!first) return null;
  if ("text" in first) return { url, text: first.text };
  if (!citationUrlAllowed(first.redirectTo)) {
    log.info({ url: first.redirectTo }, "lookup: citation redirect refused");
    return null;
  }
  const second = await download(first.redirectTo);
  if (!second || !("text" in second)) {
    log.info({ url: first.redirectTo }, "lookup: citation redirect was not a page");
    return null;
  }
  return { url: first.redirectTo, text: second.text };
}

// A preview is matched and still has no alias and no evidence. It stays eligible
// for a later claims retry. A catalog match has an alias, so it does not.
const awaitingLookup = {
  OR: [
    { matchStatus: "unknown" as const },
    {
      matchStatus: "matched" as const,
      ingredient: { is: { aliases: { none: {} }, evidence: { none: {} } } },
    },
  ],
};

function itemStillNeedsLookup(item: {
  matchStatus: string;
  ingredient: { aliases: unknown[]; evidence: unknown[] } | null;
}): boolean {
  if (item.matchStatus === "unknown") return true;
  return item.matchStatus === "matched"
    && item.ingredient !== null
    && item.ingredient.aliases.length === 0
    && item.ingredient.evidence.length === 0;
}

// Does not write. `idle` means the capture is parsed and nothing still needs a lookup.
export async function readEncyclopediaLookupTarget(
  captureId: string,
  userId: string,
): Promise<"idle" | "ready"> {
  const capture = await prisma.capture.findUnique({
    where: { id_userId: { id: captureId, userId } },
    select: {
      status: true,
      items: {
        select: {
          matchStatus: true,
          ingredient: {
            select: {
              aliases: { select: { ingredientId: true }, take: 1 },
              evidence: { select: { id: true }, take: 1 },
            },
          },
        },
      },
    },
  });
  if (!capture) throw new LookupError("CAPTURE_NOT_FOUND", 404, "capture not found");
  if (capture.status !== "parsed") {
    throw new LookupError("CAPTURE_NOT_PARSED", 409, "capture has not been parsed");
  }
  return capture.items.some(itemStillNeedsLookup) ? "ready" : "idle";
}

type ClaimTarget = UnknownItem & PreviewLink;

async function performEncyclopediaLookup(
  captureId: string,
  userId: string,
  profileModel: EncyclopediaProfileModel,
  claimsModel: EncyclopediaClaimsModel,
  download: CitationPageDownloader,
): Promise<void> {
  const capture = await prisma.capture.findUnique({
    where: { id_userId: { id: captureId, userId } },
    select: {
      items: {
        where: awaitingLookup,
        orderBy: { sortOrder: "asc" },
        select: { sortOrder: true, rawToken: true, ingredientId: true },
      },
    },
  });
  if (!capture) {
    log.info({ captureId }, "lookup: capture disappeared before the run");
    return;
  }

  const counts = {
    unknown: capture.items.length,
    linkedByAlias: 0,
    ambiguous: 0,
    profileSent: 0,
    previews: 0,
    claimsSent: 0,
    promoted: 0,
  };
  const finish = (reason: string) => {
    log.info(
      { captureId, ...counts, reason },
      `lookup: finished — profile sent ${counts.profileSent}, previews ${counts.previews}, claims sent ${counts.claimsSent}, promoted ${counts.promoted}, linked ${counts.linkedByAlias} existing aliases`,
    );
  };

  const byAlias = await aliasIds(capture.items.map((item) => normalize(item.rawToken)));
  const remaining: UnknownItem[] = [];
  for (const item of capture.items) {
    const ids = [...(byAlias.get(normalize(item.rawToken)) ?? [])];
    if (ids.length === 1) {
      await prisma.captureItem.updateMany({
        where: { captureId, sortOrder: item.sortOrder, matchStatus: "unknown" },
        data: { matchStatus: "matched", ingredientId: ids[0] },
      });
      counts.linkedByAlias += 1;
      log.info({ captureId, token: item.rawToken }, "lookup: linked an existing encyclopedia alias");
      continue;
    }
    if (ids.length > 1) {
      counts.ambiguous += 1;
      log.info({ captureId, token: item.rawToken }, "lookup: ambiguous alias, not sent to the model");
      continue;
    }
    remaining.push(item);
  }

  if (remaining.length === 0) {
    finish("no unknown tokens left for the model");
    return;
  }
  if (!process.env.LOOKUP_LLM_BASE_URL?.trim() && !process.env.LLM_BASE_URL?.trim()) {
    finish("lookup model URL is unset");
    return;
  }

  const linkedIds = remaining.flatMap((item) => item.ingredientId ? [item.ingredientId] : []);
  const linked = linkedIds.length === 0 ? [] : await prisma.ingredient.findMany({
    where: { id: { in: linkedIds } },
    select: {
      id: true,
      displayName: true,
      aliases: { select: { ingredientId: true }, take: 1 },
      evidence: { select: { id: true }, take: 1 },
    },
  });
  const linkedById = new Map(linked.map((row) => [row.id, row]));
  const profileItems: UnknownItem[] = [];
  const claimTargets: ClaimTarget[] = [];
  for (const item of remaining) {
    const row = item.ingredientId ? linkedById.get(item.ingredientId) : undefined;
    if (row && row.aliases.length === 0 && row.evidence.length === 0) {
      claimTargets.push({ ...item, ingredientId: row.id, displayName: row.displayName });
      continue;
    }
    if (!row) profileItems.push(item);
  }

  const catalog = await prisma.preferenceFlag.findMany({
    orderBy: { code: "asc" },
    select: { id: true, code: true, label: true, categoryScope: true },
  });

  if (profileItems.length > 0) {
    counts.profileSent = profileItems.length;
    const tokens = profileItems.map((item) => item.rawToken);
    log.info({ captureId, tokens }, "lookup: sending tokens to the profile model");
    const received = await profileModel(
      tokens,
      catalog.map(({ code, label }) => ({ code, label })),
      abortMs(profileItems.length),
    );
    const used = new Set<number>();
    if (Array.isArray(received)) {
      for (const element of received) {
        const profile = shapeProfile(element);
        if (!profile) {
          log.info({ captureId }, "lookup: dropped a profile because its shape was incomplete");
          continue;
        }
        const item = profileItems.find((candidate) =>
          !used.has(candidate.sortOrder) && normalize(candidate.rawToken) === normalize(profile.token),
        );
        if (!item) {
          log.info({ captureId, token: profile.token }, "lookup: dropped a profile because the token was not one we sent");
          continue;
        }
        used.add(item.sortOrder);
        const written = await writePreview(captureId, item, profile, keptCatalogFlags(profile.flags, catalog));
        if (!written) {
          log.info({ captureId, token: item.rawToken }, "lookup: profile was not stored");
          continue;
        }
        counts.previews += 1;
        claimTargets.push({ ...item, ingredientId: written.ingredientId, displayName: written.displayName });
        log.info({ captureId, token: item.rawToken }, "lookup: stored preview");
      }
    }
  }

  if (claimTargets.length === 0) {
    finish("no previews to cite");
    return;
  }

  counts.claimsSent = claimTargets.length;
  log.info(
    { captureId, tokens: claimTargets.map((item) => item.rawToken) },
    "lookup: sending previews to the claims model",
  );
  const receivedClaims = await claimsModel(
    claimTargets.map((item) => ({ token: item.rawToken, displayName: item.displayName })),
    abortMs(claimTargets.length),
  );
  if (!Array.isArray(receivedClaims)) {
    finish("claims model returned nothing; previews stay");
    return;
  }

  const usedClaims = new Set<number>();
  const cited: { item: ClaimTarget; claims: ShapedClaims }[] = [];
  for (const element of receivedClaims) {
    const claims = shapeClaims(element);
    if (!claims) {
      log.info({ captureId }, "lookup: dropped a citation because its shape was incomplete");
      continue;
    }
    if (!citationUrlAllowed(claims.evidence.url)) {
      log.info(
        { captureId, token: claims.token, url: claims.evidence.url },
        "lookup: evidence url refused; the preview stays",
      );
      continue;
    }
    const item = claimTargets.find((candidate) =>
      !usedClaims.has(candidate.sortOrder) && normalize(candidate.rawToken) === normalize(claims.token),
    );
    if (!item) {
      log.info({ captureId, token: claims.token }, "lookup: dropped a citation because the token was not a preview");
      continue;
    }
    let regulatory = claims.regulatory;
    if (regulatory && !citationUrlAllowed(regulatory.url)) {
      log.info(
        { captureId, token: item.rawToken, url: regulatory.url },
        "lookup: regulatory url refused; the ingredient can still be promoted from the evidence page",
      );
      regulatory = null;
    }
    usedClaims.add(item.sortOrder);
    cited.push({ item, claims: { ...claims, regulatory } });
  }

  const urls = new Set<string>();
  for (const { claims } of cited) {
    urls.add(claims.evidence.url);
    if (claims.regulatory && claims.regulatory.url !== claims.evidence.url) urls.add(claims.regulatory.url);
  }
  const pages = new Map<string, { url: string; text: string } | null>();
  if (urls.size > 0) log.info({ captureId, urls: [...urls] }, "lookup: opening citation pages");
  await Promise.all([...urls].map(async (url) => {
    pages.set(url, await openCitation(url, download));
  }));

  const now = new Date();
  for (const { item, claims } of cited) {
    const names = [item.rawToken, item.displayName];
    const evidencePage = pages.get(claims.evidence.url) ?? null;
    const evidenceQuote = quoteFromPage(evidencePage?.text ?? null, names);
    if (!evidencePage || !evidenceQuote || !quoteOnPage(evidencePage.text, evidenceQuote)) {
      log.info(
        { captureId, token: item.rawToken, url: claims.evidence.url },
        evidencePage
          ? "lookup: evidence page did not name the ingredient; the preview stays"
          : "lookup: evidence page was not usable; the preview stays",
      );
      continue;
    }
    let regulatory: (RegulatoryProposal & { quote: string }) | null = null;
    if (claims.regulatory) {
      const regulatoryPage = pages.get(claims.regulatory.url) ?? null;
      const regulatoryQuote = quoteFromPage(regulatoryPage?.text ?? null, names);
      if (!regulatoryPage || !regulatoryQuote || !quoteOnPage(regulatoryPage.text, regulatoryQuote)) {
        log.info(
          { captureId, token: item.rawToken, url: claims.regulatory.url },
          "lookup: regulatory page did not name the ingredient; promoting without it",
        );
      } else {
        regulatory = { ...claims.regulatory, url: regulatoryPage.url, quote: regulatoryQuote };
      }
    }
    const promoted = await promotePreview(
      captureId,
      item,
      item.ingredientId,
      { ...claims.evidence, url: evidencePage.url, quote: evidenceQuote },
      regulatory,
      now,
    );
    if (promoted) counts.promoted += 1;
    log.info(
      { captureId, token: item.rawToken, url: claims.evidence.url, promoted },
      promoted ? "lookup: promoted preview" : "lookup: evidence quote matched but the preview was not promoted",
    );
  }

  finish("citation checks done");
}

// On every exit for a capture this user owns, lookupStatus becomes finished.
// A userId that does not own the capture writes nothing. Previews are left in place.
export async function runEncyclopediaLookup(
  captureId: string,
  userId: string,
  profileModel: EncyclopediaProfileModel,
  claimsModel: EncyclopediaClaimsModel,
  download: CitationPageDownloader,
): Promise<void> {
  try {
    await performEncyclopediaLookup(captureId, userId, profileModel, claimsModel, download);
  } finally {
    await prisma.capture.updateMany({
      where: { id: captureId, userId },
      data: { lookupStatus: "finished" },
    });
  }
}
