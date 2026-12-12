// Background lookup for capture items that stayed unknown.
// One model call, then a page check, then encyclopedia rows.
import { LookupStatus, normalize, prisma } from "@project/db";
import { log } from "@project/log";

const MODEL_TIMEOUT_MS = 20_000;
const RATE_LIMIT_WAIT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 10_000;
const DOWNLOAD_BYTE_CAP = 1_000_000;

const ORIGINS = new Set(["plant", "synthetic", "animal", "mineral", "mixed"]);
const CLAIMS = new Set(["safety", "function", "controversy"]);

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

const SYSTEM_PROMPT = `You identify ingredients missing from a product encyclopedia.
Reply with JSON only, no markdown, in this shape:
{"ingredients":[{"token":"","displayName":"","originSummary":"plant|synthetic|animal|mineral|mixed","manufacturerUse":"","profileSummary":"","evidence":{"claimType":"safety|function|controversy","summary":"","publisher":"","url":"","quote":""},"regulatory":{"jurisdiction":"","statusText":"","authority":"","url":"","quote":""}}]}
Rules:
1. Include only tokens from the user message. Never add a token.
2. evidence.quote is a verbatim passage from the page at evidence.url.
3. regulatory may be null. When present, regulatory.quote is a verbatim passage from regulatory.url.
4. originSummary is one of plant, synthetic, animal, mineral, mixed.
5. Omit a token you cannot support with a real page and a verbatim quote.`;

type Origin = "plant" | "synthetic" | "animal" | "mineral" | "mixed";
type Claim = "safety" | "function" | "controversy";

type EvidenceProposal = {
  claimType: Claim;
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

type Proposal = {
  token: string;
  displayName: string;
  originSummary: Origin;
  manufacturerUse: string;
  profileSummary: string;
  evidence: EvidenceProposal;
  regulatory: RegulatoryProposal | null;
};

type UnknownItem = { sortOrder: number; rawToken: string };

class SkipToken extends Error {
  constructor() {
    super("skip token");
    this.name = "SkipToken";
  }
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugFor(displayName: string): string | null {
  const slug = normalize(displayName).replaceAll(" ", "-");
  return slug.length > 0 ? slug : null;
}

function strengthFor(publisher: string): "strong" | "moderate" | "limited" {
  const folded = publisher.trim().toLowerCase();
  if (STRONG_PUBLISHERS.has(folded)) return "strong";
  if (/\bjournal\b/.test(folded)) return "moderate";
  return "limited";
}

function collapsed(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function pagePlainText(html: string): string {
  return collapsed(html.replace(/<[^>]*>/g, " "));
}

function ipv4ToInt(host: string): number | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8) + octet;
  }
  return value >>> 0;
}

function isBlockedV4(ip: number): boolean {
  const inCidr = (base: number, bits: number) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (ip & mask) === (base >>> 0);
  };
  return (
    inCidr(0, 8) ||
    inCidr(0x0a000000, 8) ||
    inCidr(0x7f000000, 8) ||
    inCidr(0xa9fe0000, 16) ||
    inCidr(0xac100000, 12) ||
    inCidr(0xc0a80000, 16)
  );
}

function isBlockedAddress(host: string): boolean {
  const ipv4 = ipv4ToInt(host);
  if (ipv4 !== null) return isBlockedV4(ipv4);
  if (/^\d+$/.test(host)) {
    const asInt = Number(host);
    if (Number.isSafeInteger(asInt) && asInt >= 0 && asInt <= 0xffffffff) return isBlockedV4(asInt);
  }
  if (/^0x[0-9a-f]+$/i.test(host)) {
    const asInt = Number(host);
    if (Number.isSafeInteger(asInt) && asInt >= 0 && asInt <= 0xffffffff) return isBlockedV4(asInt);
  }
  if (host === "::" || host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) {
    const ip = ipv4ToInt(mapped[1] ?? "");
    return ip === null || isBlockedV4(ip);
  }
  const first = host.split(":").find((part) => part.length > 0) ?? "";
  if (/^fe[89ab]/i.test(first)) return true;
  if (/^f[cd]/i.test(first)) return true;
  return false;
}

function isAllowedCitationUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false;
  if (host === "metadata.google.internal") return false;
  return !isBlockedAddress(host);
}

function readEvidence(value: unknown): EvidenceProposal | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const summary = nonEmpty(row.summary);
  const publisher = nonEmpty(row.publisher);
  const url = nonEmpty(row.url);
  const quote = nonEmpty(row.quote);
  if (typeof row.claimType !== "string" || !CLAIMS.has(row.claimType)) return null;
  if (!summary || !publisher || !url || !quote) return null;
  if (!isAllowedCitationUrl(url)) return null;
  return { claimType: row.claimType as Claim, summary, publisher, url, quote: collapsed(quote) };
}

function readRegulatory(value: unknown): RegulatoryProposal | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const statusText = nonEmpty(row.statusText);
  const authority = nonEmpty(row.authority);
  const url = nonEmpty(row.url);
  const quote = nonEmpty(row.quote);
  if (typeof row.jurisdiction !== "string" || !/^[A-Z]{2,8}$/.test(row.jurisdiction)) return null;
  if (!statusText || !authority || !url || !quote) return null;
  if (!isAllowedCitationUrl(url)) return null;
  return {
    jurisdiction: row.jurisdiction,
    statusText,
    authority,
    url,
    quote: collapsed(quote),
  };
}

function readProposal(value: unknown): Proposal | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const token = nonEmpty(row.token);
  const displayName = nonEmpty(row.displayName);
  const manufacturerUse = nonEmpty(row.manufacturerUse);
  const profileSummary = nonEmpty(row.profileSummary);
  if (!token || !displayName || !manufacturerUse || !profileSummary) return null;
  if (typeof row.originSummary !== "string" || !ORIGINS.has(row.originSummary)) return null;
  const evidence = readEvidence(row.evidence);
  if (!evidence) return null;
  const slug = slugFor(displayName);
  if (!slug) return null;
  return {
    token,
    displayName,
    originSummary: row.originSummary as Origin,
    manufacturerUse,
    profileSummary,
    evidence,
    regulatory: row.regulatory == null ? null : readRegulatory(row.regulatory),
  };
}

function ingredientsFromCompletion(body: unknown): unknown[] | null {
  if (!body || typeof body !== "object") return null;
  const content = (body as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content;
  if (typeof content !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const ingredients = (parsed as { ingredients?: unknown }).ingredients;
  return Array.isArray(ingredients) ? ingredients : null;
}

async function requestCompletion(baseUrl: string, tokens: string[]): Promise<unknown[] | null> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const model = process.env.LLM_MODEL?.trim() || "generate";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: JSON.stringify({ tokens }) },
          ],
        }),
        signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
      });
    } catch (error) {
      log.warn({ err: error }, "encyclopedia lookup model call failed");
      return null;
    }
    if (response.status === 429) {
      if (attempt === 0) {
        await sleep(RATE_LIMIT_WAIT_MS);
        continue;
      }
      log.warn("encyclopedia lookup rate limited");
      return null;
    }
    if (!response.ok) {
      log.warn({ status: response.status }, "encyclopedia lookup model call skipped");
      return null;
    }
    const json: unknown = await response.json().catch(() => null);
    return ingredientsFromCompletion(json);
  }
  return null;
}

async function readCappedText(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > DOWNLOAD_BYTE_CAP) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function downloadPage(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (response.status !== 200) return null;
    const declared = response.headers.get("content-length");
    if (declared && Number(declared) > DOWNLOAD_BYTE_CAP) return null;
    const html = await readCappedText(response);
    return html === null ? null : pagePlainText(html);
  } catch (error) {
    log.warn({ err: error, url }, "encyclopedia lookup page download failed");
    return null;
  }
}

function quoteOnPage(quote: string, page: string | null | undefined): boolean {
  if (!page) return false;
  return page.includes(quote);
}

function isUniqueConflict(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code === "P2002";
}

function utcCalendarDate(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

async function linkKnownAliases(captureId: string, items: UnknownItem[]): Promise<UnknownItem[]> {
  const keys = [...new Set(items.map((item) => normalize(item.rawToken)).filter(Boolean))];
  const aliases = keys.length === 0
    ? []
    : await prisma.ingredientAlias.findMany({
      where: { normalized: { in: keys } },
      select: { normalized: true, ingredientId: true },
    });
  const byAlias = new Map<string, Set<string>>();
  for (const alias of aliases) {
    const ids = byAlias.get(alias.normalized) ?? new Set<string>();
    ids.add(alias.ingredientId);
    byAlias.set(alias.normalized, ids);
  }

  const stillUnknown: UnknownItem[] = [];
  for (const item of items) {
    const ids = [...(byAlias.get(normalize(item.rawToken)) ?? [])];
    if (ids.length > 1) continue;
    if (ids.length === 1) {
      await prisma.captureItem.updateMany({
        where: { captureId, sortOrder: item.sortOrder, matchStatus: "unknown" },
        data: { matchStatus: "matched", ingredientId: ids[0] },
      });
      continue;
    }
    stillUnknown.push(item);
  }
  return stillUnknown;
}

async function writeProposal(
  captureId: string,
  item: UnknownItem,
  proposal: Proposal,
  pages: Map<string, string | null>,
): Promise<void> {
  if (!quoteOnPage(proposal.evidence.quote, pages.get(proposal.evidence.url))) return;
  const regulatory = proposal.regulatory && quoteOnPage(proposal.regulatory.quote, pages.get(proposal.regulatory.url))
    ? proposal.regulatory
    : null;
  const slug = slugFor(proposal.displayName);
  if (!slug) return;
  const normalized = normalize(item.rawToken);
  if (!normalized) return;

  try {
    await prisma.$transaction(async (tx) => {
      const clash = await tx.ingredient.findUnique({ where: { slug }, select: { id: true } });
      if (clash) throw new SkipToken();
      const ingredient = await tx.ingredient.create({
        data: { slug, displayName: proposal.displayName },
      });
      await tx.ingredientAlias.create({
        data: {
          ingredientId: ingredient.id,
          name: item.rawToken,
          nameType: "common",
          normalized,
        },
      });
      await tx.ingredientProfile.create({
        data: {
          ingredientId: ingredient.id,
          originSummary: proposal.originSummary,
          manufacturerUse: proposal.manufacturerUse,
          summary: proposal.profileSummary,
        },
      });
      await tx.evidence.create({
        data: {
          ingredientId: ingredient.id,
          claimType: proposal.evidence.claimType,
          summary: proposal.evidence.summary,
          sourceQuote: proposal.evidence.quote,
          sourceUrl: proposal.evidence.url,
          publisher: proposal.evidence.publisher,
          strength: strengthFor(proposal.evidence.publisher),
          publishedOn: null,
        },
      });
      if (regulatory) {
        await tx.regulatoryStatus.create({
          data: {
            ingredientId: ingredient.id,
            jurisdiction: regulatory.jurisdiction,
            statusText: regulatory.statusText,
            authority: regulatory.authority,
            sourceUrl: regulatory.url,
            sourceQuote: regulatory.quote,
            asOfDate: utcCalendarDate(new Date()),
          },
        });
      }
      const updated = await tx.captureItem.updateMany({
        where: { captureId, sortOrder: item.sortOrder, matchStatus: "unknown" },
        data: { matchStatus: "matched", ingredientId: ingredient.id },
      });
      if (updated.count !== 1) throw new SkipToken();
    });
  } catch (error) {
    if (error instanceof SkipToken || isUniqueConflict(error)) return;
    throw error;
  }
}

async function executeLookup(captureId: string, userId: string): Promise<void> {
  const capture = await prisma.capture.findUnique({
    where: { id_userId: { id: captureId, userId } },
    select: { id: true },
  });
  if (!capture) return;

  const unknownItems = await prisma.captureItem.findMany({
    where: { captureId, matchStatus: "unknown" },
    select: { sortOrder: true, rawToken: true },
    orderBy: { sortOrder: "asc" },
  });
  const pending = await linkKnownAliases(captureId, unknownItems);
  const forModel = pending.filter((item) => {
    const key = normalize(item.rawToken);
    return key.length > 0;
  });
  if (forModel.length === 0) return;

  const baseUrl = process.env.LLM_BASE_URL?.trim();
  if (!baseUrl) return;

  const elements = await requestCompletion(baseUrl, forModel.map((item) => item.rawToken));
  if (!elements) return;

  const waiting = new Map<string, UnknownItem[]>();
  for (const item of forModel) {
    const key = normalize(item.rawToken);
    const bucket = waiting.get(key) ?? [];
    bucket.push(item);
    waiting.set(key, bucket);
  }

  const proposals: { item: UnknownItem; proposal: Proposal }[] = [];
  for (const element of elements) {
    const proposal = readProposal(element);
    if (!proposal) continue;
    const bucket = waiting.get(normalize(proposal.token));
    const item = bucket?.shift();
    if (!item) continue;
    proposals.push({ item, proposal });
  }

  const urls = new Set<string>();
  for (const { proposal } of proposals) {
    urls.add(proposal.evidence.url);
    if (proposal.regulatory) urls.add(proposal.regulatory.url);
  }
  const pages = new Map<string, string | null>();
  await Promise.all([...urls].map(async (url) => {
    pages.set(url, await downloadPage(url));
  }));

  for (const { item, proposal } of proposals) {
    await writeProposal(captureId, item, proposal, pages);
  }
}

export async function runEncyclopediaLookup(captureId: string, userId: string): Promise<void> {
  try {
    await executeLookup(captureId, userId);
  } finally {
    await prisma.capture.updateMany({
      where: { id: captureId, userId },
      data: { lookupStatus: LookupStatus.finished },
    });
  }
}
