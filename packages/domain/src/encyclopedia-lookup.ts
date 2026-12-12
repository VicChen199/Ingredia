// Encyclopedia lookup: claim a parsed capture, link aliases the scan missed,
// and store model proposals whose citation quotes are on the fetched page.
// Contract: docs/specs/capture/encyclopedia-lookup.md.
import { prisma } from "@project/db";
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

export type EncyclopediaLookupModel = (tokens: string[]) => Promise<unknown[] | null>;
export type CitationPageDownloader = (url: string) => Promise<string | null>;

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
  quote: string;
};

type RegulatoryProposal = {
  jurisdiction: string;
  statusText: string;
  authority: string;
  url: string;
  quote: string;
};

type ShapedProposal = {
  token: string;
  displayName: string;
  originSummary: OriginSummary;
  manufacturerUse: string;
  profileSummary: string;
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
  const quote = nonEmpty(row.quote);
  if (!isClaim(row.claimType) || !summary || !publisher || !url || !quote) return null;
  return { claimType: row.claimType, summary, publisher, url, quote };
}

function shapeRegulatory(value: unknown): RegulatoryProposal | null {
  if (value == null || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const jurisdiction = typeof row.jurisdiction === "string" ? row.jurisdiction.trim() : "";
  const statusText = nonEmpty(row.statusText);
  const authority = nonEmpty(row.authority);
  const url = nonEmpty(row.url);
  const quote = nonEmpty(row.quote);
  if (!/^[A-Z]{2,8}$/.test(jurisdiction) || !statusText || !authority || !url || !quote) return null;
  return { jurisdiction, statusText, authority, url, quote };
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
  };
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
  proposal: ShapedProposal,
  now: Date,
): Promise<void> {
  const slug = slugFromDisplayName(proposal.displayName);
  const normalized = normalize(item.rawToken);
  if (!slug || !normalized) return;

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
        },
      });
      const updated = await tx.captureItem.updateMany({
        where: { captureId, sortOrder: item.sortOrder, matchStatus: "unknown" },
        data: { matchStatus: "matched", ingredientId: ingredient.id },
      });
      if (updated.count !== 1) throw new LookupItemChanged();
    });
  } catch (error) {
    if (error instanceof LookupItemChanged || isUniqueViolation(error)) return;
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
  if (!capture) return;

  const byAlias = await aliasIds(capture.items.map((item) => normalize(item.rawToken)));
  const remaining: UnknownItem[] = [];
  for (const item of capture.items) {
    const ids = [...(byAlias.get(normalize(item.rawToken)) ?? [])];
    if (ids.length === 1) {
      await prisma.captureItem.updateMany({
        where: { captureId, sortOrder: item.sortOrder, matchStatus: "unknown" },
        data: { matchStatus: "matched", ingredientId: ids[0] },
      });
      continue;
    }
    if (ids.length > 1) continue;
    remaining.push(item);
  }

  if (remaining.length === 0) return;
  if (!process.env.LLM_BASE_URL?.trim()) return;

  const received = await complete(remaining.map((item) => item.rawToken));
  if (!Array.isArray(received)) return;

  const used = new Set<number>();
  const shaped: { item: UnknownItem; proposal: ShapedProposal }[] = [];
  for (const element of received) {
    const proposal = shapeProposal(element);
    if (!proposal || !citationUrlAllowed(proposal.evidence.url)) continue;
    const item = remaining.find((candidate) =>
      !used.has(candidate.sortOrder) && normalize(candidate.rawToken) === normalize(proposal.token),
    );
    if (!item) continue;
    const regulatory = proposal.regulatory && citationUrlAllowed(proposal.regulatory.url)
      ? proposal.regulatory
      : null;
    used.add(item.sortOrder);
    shaped.push({ item, proposal: { ...proposal, regulatory } });
  }

  const urls = new Set<string>();
  for (const { proposal } of shaped) {
    urls.add(proposal.evidence.url);
    if (proposal.regulatory && proposal.regulatory.url !== proposal.evidence.url) {
      urls.add(proposal.regulatory.url);
    }
  }
  const pages = new Map<string, string | null>();
  await Promise.all([...urls].map(async (url) => {
    pages.set(url, await download(url));
  }));

  const now = new Date();
  for (const { item, proposal } of shaped) {
    if (!quoteOnPage(pages.get(proposal.evidence.url) ?? null, proposal.evidence.quote)) continue;
    const regulatory = proposal.regulatory
      && quoteOnPage(pages.get(proposal.regulatory.url) ?? null, proposal.regulatory.quote)
      ? proposal.regulatory
      : null;
    await writeKeptToken(captureId, item, { ...proposal, regulatory }, now);
  }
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
