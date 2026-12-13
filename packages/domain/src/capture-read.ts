import { prisma } from "@project/db";
import { z } from "zod";

export const captureReadParamsSchema = z.object({ id: z.string().min(1) });

export class CaptureReadError extends Error {
  constructor(
    readonly status: 401 | 404,
    readonly code: "unauthorized" | "not_found",
    message: string,
  ) {
    super(message);
    this.name = "CaptureReadError";
  }
}

// Newest first, undated last. Kept outside the `as const` select because
// Prisma's orderBy takes a mutable array.
const evidenceOrder = [
  { publishedOn: { sort: "desc" as const, nulls: "last" as const } },
  { summary: "asc" as const },
];

// Select only the fields in the public contract. Nested relations are batched
// by Prisma, rather than queried once per item.
const captureReadSelect = {
  id: true,
  source: true,
  status: true,
  lookupStatus: true,
  lookupStartedAt: true,
  lookupDeadlineAt: true,
  blobName: true,
  rawText: true,
  createdAt: true,
  updatedAt: true,
  items: {
    orderBy: { sortOrder: "asc" },
    select: {
      sortOrder: true,
      rawToken: true,
      ingredientId: true,
      matchStatus: true,
      ingredient: {
        select: {
          id: true,
          slug: true,
          displayName: true,
          profile: {
            select: { originSummary: true, manufacturerUse: true, summary: true },
          },
          aliases: { select: { ingredientId: true }, take: 1 },
          flags: {
            orderBy: { flag: { code: "asc" } },
            select: {
              productCategory: true,
              flag: {
                select: { id: true, code: true, label: true, categoryScope: true },
              },
            },
          },
          evidence: {
            orderBy: evidenceOrder,
            // sourceQuote is internal-only and never selected.
            select: {
              claimType: true,
              summary: true,
              sourceUrl: true,
              publisher: true,
              strength: true,
              publishedOn: true,
            },
          },
          regulatoryStatuses: {
            orderBy: { jurisdiction: "asc" },
            select: {
              jurisdiction: true,
              statusText: true,
              authority: true,
              sourceUrl: true,
              asOfDate: true,
            },
          },
        },
      },
    },
  },
} as const;

async function findCaptureRows(userId: string) {
  return prisma.capture.findMany({
    where: { userId },
    select: captureReadSelect,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
}

type CaptureReadRow = Awaited<ReturnType<typeof findCaptureRows>>[number];

// DATE columns arrive as UTC midnight; the contract is a calendar date.
function toCalendarDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toCaptureView(row: CaptureReadRow, enabledFlags: Set<string>) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lookupStartedAt: row.lookupStartedAt === null ? null : row.lookupStartedAt.toISOString(),
    lookupDeadlineAt: row.lookupDeadlineAt === null ? null : row.lookupDeadlineAt.toISOString(),
    items: row.items.map(({ ingredient, ...item }) => ({
      ...item,
      ingredient: ingredient === null ? null : {
        id: ingredient.id,
        slug: ingredient.slug,
        displayName: ingredient.displayName,
        hasAlias: ingredient.aliases.length > 0,
        profile: ingredient.profile,
        flags: ingredient.flags.map(({ flag, productCategory }) => ({
          ...flag,
          productCategory,
          enabledByUser: enabledFlags.has(flag.id),
        })),
        evidence: ingredient.evidence.map(({ publishedOn, ...evidence }) => ({
          ...evidence,
          publishedOn: publishedOn === null ? null : toCalendarDate(publishedOn),
        })),
        regulatoryStatuses: ingredient.regulatoryStatuses.map(({ asOfDate, ...status }) => ({
          ...status,
          asOfDate: toCalendarDate(asOfDate),
        })),
      },
    })),
  };
}

export type CaptureView = ReturnType<typeof toCaptureView>;

async function requireUser(userId: string): Promise<void> {
  if (!userId || !(await prisma.user.findUnique({ where: { id: userId }, select: { id: true } }))) {
    throw new CaptureReadError(401, "unauthorized", "A signed-in user is required");
  }
}

async function getEnabledFlags(userId: string): Promise<Set<string>> {
  const preferences = await prisma.userPreference.findMany({
    where: { userId },
    select: { flagId: true },
  });
  return new Set(preferences.map(({ flagId }) => flagId));
}

export async function listCaptures(userId: string): Promise<CaptureView[]> {
  await requireUser(userId);
  const [rows, enabledFlags] = await Promise.all([
    findCaptureRows(userId), getEnabledFlags(userId),
  ]);
  return rows.map((row) => toCaptureView(row, enabledFlags));
}

export async function getCapture(userId: string, id: string): Promise<CaptureView> {
  await requireUser(userId);
  const row = await prisma.capture.findUnique({
    where: { id_userId: { id, userId } },
    select: captureReadSelect,
  });
  if (!row) throw new CaptureReadError(404, "not_found", "Capture not found");
  return toCaptureView(row, await getEnabledFlags(userId));
}
