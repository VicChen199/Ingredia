// Capture processing: choosing pasted text or the image reader, tokenizing,
// alias matching, and CaptureItem writes. Behavior contract:
// docs/specs/capture/process.md.
import { z } from "zod";
import { CaptureStatus, normalize, prisma } from "@project/db";
import { tokenize } from "./ingredient-text";
export { tokenize } from "./ingredient-text";
export { normalize };

export const MAX_PROCESS_TEXT_LENGTH = 10_000;

// Reads label text from a Capture's stored image. Injected by the route so
// domain never imports the OCR or storage SDKs.
export type ImageTextReader = (blobName: string) => Promise<string>;
export type LabelCleaner = (text: string)=>Promise<string | null>;

export const processRequestSchema = z.object({
  text: z.string().trim().min(1).max(MAX_PROCESS_TEXT_LENGTH).optional(),
});

export type MatchStatus = "matched" | "unknown" | "ambiguous";

export type ProcessedItem = {
  sortOrder: number;
  rawToken: string;
  ingredientId: string | null;
  matchStatus: MatchStatus;
};

export class ProcessError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// OCR wraps label lines mid-ingredient, so its line breaks are not separators.
export function cleanOcrText(text: string): string {
  return text.replace(/\s*\r?\n\s*/g, " ").trim();
}

async function matchTokens(tokens: string[]): Promise<ProcessedItem[]> {
  const normalized = tokens.map(normalize);
  const lookup = [...new Set(normalized.filter(Boolean))];

  const aliases = await prisma.ingredientAlias.findMany({
    where: { normalized: { in: lookup } },
    select: { normalized: true, ingredientId: true },
  });

  const ingredientsByAlias = new Map<string, Set<string>>();
  for (const alias of aliases) {
    const ids = ingredientsByAlias.get(alias.normalized) ?? new Set<string>();
    ids.add(alias.ingredientId);
    ingredientsByAlias.set(alias.normalized, ids);
  }

  return tokens.map((rawToken, sortOrder) => {
    const ids = [...(ingredientsByAlias.get(normalized[sortOrder]!) ?? [])];
    if (ids.length === 1) {
      return { sortOrder, rawToken, ingredientId: ids[0]!, matchStatus: "matched" };
    }
    return {
      sortOrder,
      rawToken,
      ingredientId: null,
      matchStatus: ids.length > 1 ? "ambiguous" : "unknown",
    };
  });
}

async function readCaptureText(blobName: string | null, readImageText: ImageTextReader) {
  if (blobName) {
    try {
      return cleanOcrText(await readImageText(blobName));
    } catch {
      // Fall through: any read failure leaves the Capture uploaded.
    }
  }
  throw new ProcessError("TEXT_EXTRACTION_FAILED", 502, "the label image could not be read");
}

export async function processCapture(
  userId: string,
  captureId: string,
  text: string | undefined,
  readImageText: ImageTextReader,
  cleanLabel: LabelCleaner,
) {
  if (text !== undefined && tokenize(text).length === 0) {
    throw new ProcessError("INVALID_PROCESS_REQUEST", 400, "text contains no ingredients");
  }

  const capture = await prisma.capture.findUnique({
    where: { id_userId: { id: captureId, userId } },
    select: { status: true, blobName: true },
  });
  if (!capture) {
    throw new ProcessError("CAPTURE_NOT_FOUND", 404, "capture not found");
  }
  if (capture.status !== CaptureStatus.uploaded) {
    throw new ProcessError("CAPTURE_NOT_PROCESSABLE", 409, "capture has already been processed");
  }

  // OCR runs before the status claim, so a failed read does not consume the Capture.
  const rawText = text ?? (await readCaptureText(capture.blobName, readImageText));
  let cleaned: string | null = null;
  try {
    cleaned = await cleanLabel(rawText);
  } catch {
    // Fall through to the tokenizer.
  }
  let tokens = cleaned ? tokenize(cleaned) : [];
  if (tokens.length === 0) tokens = tokenize(rawText);
  if (tokens.length === 0) {
    throw new ProcessError("NO_INGREDIENTS_FOUND", 422,
      "No readable label text detected. Use a clearer photo or paste the label text.");
  }

  // Conditional claim: a concurrent request that already moved the status wins.
  const claimed = await prisma.capture.updateMany({
    where: { id: captureId, userId, status: CaptureStatus.uploaded },
    data: { rawText, status: CaptureStatus.extracted },
  });
  if (claimed.count === 0) {
    throw new ProcessError("CAPTURE_NOT_PROCESSABLE", 409, "capture has already been processed");
  }

  try {
    const items = await matchTokens(tokens);
    const [, updated] = await prisma.$transaction([
      prisma.captureItem.createMany({
        data: items.map((item) => ({ captureId, ...item })),
      }),
      prisma.capture.update({
        where: { id_userId: { id: captureId, userId } },
        data: { status: CaptureStatus.parsed },
        select: { id: true, status: true },
      }),
    ]);
    return { capture: updated, items };
  } catch {
    try {
      await prisma.capture.update({
        where: { id_userId: { id: captureId, userId } },
        data: { status: CaptureStatus.failed },
      });
    } catch {
      // Preserve the original processing failure if the status update fails.
    }
    throw new ProcessError("CAPTURE_PROCESS_FAILED", 500, "the capture could not be processed");
  }
}
