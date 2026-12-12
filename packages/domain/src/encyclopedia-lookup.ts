// Encyclopedia lookup: claim a parsed capture, link aliases the scan missed,
// and store model proposals whose citation quotes are on the fetched page.
// Contract: docs/specs/capture/encyclopedia-lookup.md.
import { prisma } from "@project/db";
import { log } from "@project/log";
import { normalize } from "./process";

const LOOKUP_STALE_MS = 3 * 60 * 1000;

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

export type EncyclopediaLookupModel = (
  tokens: string[],
  catalog: { code: string; label: string }[],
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

type UnknownItem = { sortOrder: number; rawToken: string };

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

type ShapedProposal = {
  token: string;
  displayName: string;
  originSummary: OriginSummary;
  manufacturerUse: string;
  profileSummary: string;
  evidence: EvidenceProposal;
  regulatory: RegulatoryProposal | null;
  flags: unknown;
};

type KeptProposal = ShapedProposal & {
  evidence: EvidenceProposal & { quote: string };
  regulatory: (RegulatoryProposal & { quote: string }) | null;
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

function shapeProposal(value: unknown): ShapedProposal | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const token = nonEmpty(row.token);
  const displayName = nonEmpty(row.displayName);
  const manufacturerUse = nonEmpty(row.manufacturerUse);
  const profileSummary = nonEmpty(row.profileSummary);
  const evidence = shapeEvidence(row.evidence);
  if (!token || !displayName || !isOrigin(row.originSummary) || !manufacturerUse || !profileSummary || !evidence) {
    return null;
  }
  return {
    token,
    displayName,
    originSummary: row.originSummary,
    manufacturerUse,
    profileSummary,
    evidence,
    regulatory: shapeRegulatory(row.regulatory),
    flags: row.flags,
  };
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

async function writeKeptToken(
  captureId: string,
  item: UnknownItem,
  proposal: KeptProposal,
  flags: CatalogFlag[],
  now: Date,
): Promise<boolean> {
  const slug = slugFromDisplayName(proposal.displayName);
  const normalized = normalize(item.rawToken);
  if (!slug || !normalized) return false;

  try {
    await prisma.$transaction(async (tx) => {
      const ingredient = await tx.ingredient.create({
        data: {
          slug,
          displayName: proposal.displayName,
          aliases: {
            create: { name: item.rawToken, nameType: "common", normalized },
          },
          profile: {
            create: {
              originSummary: proposal.originSummary,
              manufacturerUse: proposal.manufacturerUse,
              summary: proposal.profileSummary,
            },
          },
          evidence: {
            create: {
              claimType: proposal.evidence.claimType,
              summary: proposal.evidence.summary,
              sourceQuote: proposal.evidence.quote,
              sourceUrl: proposal.evidence.url,
              publisher: proposal.evidence.publisher,
              strength: strengthFor(proposal.evidence.publisher),
              publishedOn: null,
            },
          },
          ...(proposal.regulatory
            ? {
                regulatoryStatuses: {
                  create: {
                    jurisdiction: proposal.regulatory.jurisdiction,
                    statusText: proposal.regulatory.statusText,
                    authority: proposal.regulatory.authority,
                    sourceUrl: proposal.regulatory.url,
                    sourceQuote: proposal.regulatory.quote,
                    asOfDate: utcCalendarDate(now),
                  },
                },
              }
            : {}),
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
        where: { captureId, sortOrder: item.sortOrder, matchStatus: "unknown" },
        data: { matchStatus: "matched", ingredientId: ingredient.id },
      });
      if (updated.count !== 1) throw new LookupItemChanged();
    });
    return true;
  } catch (error) {
    if (error instanceof LookupItemChanged || isUniqueViolation(error)) return false;
    throw error;
  }
}

// Parsed, owned by the caller, and either not running or stale. A lost race
// returns false. Idle captures are not claimed here.
export async function claimEncyclopediaLookup(
  captureId: string,
  userId: string,
  now = new Date(),
): Promise<boolean> {
  const staleAt = new Date(now.getTime() - LOOKUP_STALE_MS);
  const claimed = await prisma.capture.updateMany({
    where: {
      id: captureId,
      userId,
      status: "parsed",
      OR: [
        { lookupStatus: { not: "running" } },
        { lookupStartedAt: { lte: staleAt } },
      ],
    },
    data: { lookupStatus: "running", lookupStartedAt: now },
  });
  return claimed.count > 0;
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

// Does not write. `idle` means the capture is parsed and has no unknown items.
export async function readEncyclopediaLookupTarget(
  captureId: string,
  userId: string,
): Promise<"idle" | "ready"> {
  const capture = await prisma.capture.findUnique({
    where: { id_userId: { id: captureId, userId } },
    select: { status: true, items: { select: { matchStatus: true } } },
  });
  if (!capture) throw new LookupError("CAPTURE_NOT_FOUND", 404, "capture not found");
  if (capture.status !== "parsed") {
    throw new LookupError("CAPTURE_NOT_PARSED", 409, "capture has not been parsed");
  }
  const unknown = capture.items.some((item) => item.matchStatus === "unknown");
  return unknown ? "ready" : "idle";
}

async function performEncyclopediaLookup(
  captureId: string,
  userId: string,
  complete: EncyclopediaLookupModel,
  download: CitationPageDownloader,
): Promise<void> {
  const capture = await prisma.capture.findUnique({
    where: { id_userId: { id: captureId, userId } },
    select: {
      items: {
        where: { matchStatus: "unknown" },
        orderBy: { sortOrder: "asc" },
        select: { sortOrder: true, rawToken: true },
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
    sentToModel: 0,
    modelReturned: 0,
    modelMatched: 0,
    stored: 0,
  };
  const finish = (reason: string) => {
    log.info(
      { captureId, ...counts, reason },
      `lookup: finished — model returned information for ${counts.modelMatched} of ${counts.sentToModel} sent, stored ${counts.stored} new ingredients, linked ${counts.linkedByAlias} existing aliases`,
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

  counts.sentToModel = remaining.length;
  if (remaining.length === 0) {
    finish("no unknown tokens left for the model");
    return;
  }
  if (!process.env.LOOKUP_LLM_BASE_URL?.trim() && !process.env.LLM_BASE_URL?.trim()) {
    finish("lookup model URL is unset");
    return;
  }

  const catalog = await prisma.preferenceFlag.findMany({
    orderBy: { code: "asc" },
    select: { id: true, code: true, label: true, categoryScope: true },
  });
  const tokens = remaining.map((item) => item.rawToken);
  log.info({ captureId, tokens }, "lookup: sending tokens to the model");
  const received = await complete(
    tokens,
    catalog.map(({ code, label }) => ({ code, label })),
  );
  if (!Array.isArray(received)) {
    finish("model returned nothing");
    return;
  }
  counts.modelReturned = received.length;

  const used = new Set<number>();
  const shaped: { item: UnknownItem; proposal: ShapedProposal }[] = [];
  for (const element of received) {
    const proposal = shapeProposal(element);
    if (!proposal) {
      log.info({ captureId }, "lookup: dropped a model proposal because its shape was incomplete");
      continue;
    }
    if (!citationUrlAllowed(proposal.evidence.url)) {
      log.info(
        { captureId, token: proposal.token, url: proposal.evidence.url },
        "lookup: dropped a model proposal because the evidence url was refused",
      );
      continue;
    }
    const item = remaining.find((candidate) =>
      !used.has(candidate.sortOrder) && normalize(candidate.rawToken) === normalize(proposal.token),
    );
    if (!item) {
      log.info(
        { captureId, token: proposal.token },
        "lookup: dropped a model proposal because the token was not one we sent",
      );
      continue;
    }
    let regulatory = proposal.regulatory;
    if (regulatory && !citationUrlAllowed(regulatory.url)) {
      log.info(
        { captureId, token: item.rawToken, url: regulatory.url },
        "lookup: regulatory url refused; the ingredient can still be stored from the evidence page",
      );
      regulatory = null;
    }
    used.add(item.sortOrder);
    shaped.push({ item, proposal: { ...proposal, regulatory } });
  }
  counts.modelMatched = shaped.length;
  log.info(
    { captureId, asked: tokens.length, modelReturned: received.length, modelMatched: shaped.length },
    `lookup: model replied with ${received.length} ${received.length === 1 ? "proposal" : "proposals"}, ${shaped.length} of ${tokens.length} tokens are usable`,
  );

  for (const item of remaining) {
    if (!used.has(item.sortOrder)) {
      log.info({ captureId, token: item.rawToken }, "lookup: model returned no usable information for this token");
    }
  }

  const urls = new Set<string>();
  for (const { proposal } of shaped) {
    urls.add(proposal.evidence.url);
    if (proposal.regulatory && proposal.regulatory.url !== proposal.evidence.url) {
      urls.add(proposal.regulatory.url);
    }
  }
  const pages = new Map<string, { url: string; text: string } | null>();
  if (urls.size > 0) {
    log.info({ captureId, urls: [...urls] }, "lookup: opening citation pages");
  }
  await Promise.all([...urls].map(async (url) => {
    pages.set(url, await openCitation(url, download));
  }));

  const now = new Date();
  for (const { item, proposal } of shaped) {
    const names = [item.rawToken, proposal.displayName];
    const evidencePage = pages.get(proposal.evidence.url) ?? null;
    const evidenceQuote = quoteFromPage(evidencePage?.text ?? null, names);
    if (!evidencePage || !evidenceQuote || !quoteOnPage(evidencePage.text, evidenceQuote)) {
      log.info(
        { captureId, token: item.rawToken, url: proposal.evidence.url },
        evidencePage
          ? "lookup: evidence page did not name the ingredient"
          : "lookup: evidence page was not usable",
      );
      continue;
    }
    let regulatory: KeptProposal["regulatory"] = null;
    if (proposal.regulatory) {
      const regulatoryPage = pages.get(proposal.regulatory.url) ?? null;
      const regulatoryQuote = quoteFromPage(regulatoryPage?.text ?? null, names);
      if (!regulatoryPage || !regulatoryQuote || !quoteOnPage(regulatoryPage.text, regulatoryQuote)) {
        log.info(
          { captureId, token: item.rawToken, url: proposal.regulatory.url },
          "lookup: regulatory page did not name the ingredient; storing the ingredient without it",
        );
      } else {
        regulatory = { ...proposal.regulatory, url: regulatoryPage.url, quote: regulatoryQuote };
      }
    }
    const stored = await writeKeptToken(
      captureId,
      item,
      {
        ...proposal,
        evidence: { ...proposal.evidence, url: evidencePage.url, quote: evidenceQuote },
        regulatory,
      },
      keptCatalogFlags(proposal.flags, catalog),
      now,
    );
    if (stored) counts.stored += 1;
    log.info(
      { captureId, token: item.rawToken, url: proposal.evidence.url, stored },
      stored
        ? "lookup: stored ingredient"
        : "lookup: evidence quote matched but the ingredient was not stored",
    );
  }

  finish("citation checks done");
}

// On every exit for a capture this user owns, lookupStatus becomes finished.
// A userId that does not own the capture writes nothing.
export async function runEncyclopediaLookup(
  captureId: string,
  userId: string,
  complete: EncyclopediaLookupModel,
  download: CitationPageDownloader,
): Promise<void> {
  try {
    await performEncyclopediaLookup(captureId, userId, complete, download);
  } finally {
    await prisma.capture.updateMany({
      where: { id: captureId, userId },
      data: { lookupStatus: "finished" },
    });
  }
}
