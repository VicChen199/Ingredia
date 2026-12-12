// Claims one parsed capture for an encyclopedia lookup.
// The route enqueues the job; this module only owns the claim.
import { LookupStatus, prisma } from "@project/db";

const LOOKUP_WINDOW_MS = 3 * 60 * 1000;

export class LookupError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "LookupError";
  }
}

export type RunningClaim = {
  lookupStatus: "running";
  claimedAt: Date;
  previousLookupStatus: "idle" | "running" | "finished";
  previousLookupStartedAt: Date | null;
};

export type LookupStart = { lookupStatus: "idle" } | RunningClaim;

function lookupInProgress(status: LookupStatus, startedAt: Date | null, now: Date): boolean {
  if (status !== LookupStatus.running || startedAt === null) return false;
  return now.getTime() - startedAt.getTime() < LOOKUP_WINDOW_MS;
}

export async function claimEncyclopediaLookup(
  userId: string,
  captureId: string,
  now = new Date(),
): Promise<LookupStart> {
  const capture = await prisma.capture.findUnique({
    where: { id_userId: { id: captureId, userId } },
    select: {
      status: true,
      lookupStatus: true,
      lookupStartedAt: true,
      items: {
        where: { matchStatus: "unknown" },
        select: { sortOrder: true },
        take: 1,
      },
    },
  });
  if (!capture) {
    throw new LookupError("CAPTURE_NOT_FOUND", 404, "capture not found");
  }
  if (capture.status !== "parsed") {
    throw new LookupError("CAPTURE_NOT_PARSED", 409, "capture has not been parsed");
  }
  if (lookupInProgress(capture.lookupStatus, capture.lookupStartedAt, now)) {
    throw new LookupError("LOOKUP_IN_PROGRESS", 409, "a lookup is already running");
  }
  if (capture.items.length === 0) {
    return { lookupStatus: "idle" };
  }

  const cutoff = new Date(now.getTime() - LOOKUP_WINDOW_MS);
  const claimed = await prisma.capture.updateMany({
    where: {
      id: captureId,
      userId,
      status: "parsed",
      OR: [
        { lookupStatus: { not: LookupStatus.running } },
        { lookupStartedAt: null },
        { lookupStartedAt: { lte: cutoff } },
      ],
    },
    data: { lookupStatus: LookupStatus.running, lookupStartedAt: now },
  });
  if (claimed.count !== 1) {
    throw new LookupError("LOOKUP_IN_PROGRESS", 409, "a lookup is already running");
  }

  return {
    lookupStatus: "running",
    claimedAt: now,
    previousLookupStatus: capture.lookupStatus,
    previousLookupStartedAt: capture.lookupStartedAt,
  };
}

export async function revertEncyclopediaLookupClaim(
  userId: string,
  captureId: string,
  claim: RunningClaim,
): Promise<void> {
  await prisma.capture.updateMany({
    where: {
      id: captureId,
      userId,
      lookupStatus: LookupStatus.running,
      lookupStartedAt: claim.claimedAt,
    },
    data: {
      lookupStatus: claim.previousLookupStatus,
      lookupStartedAt: claim.previousLookupStartedAt,
    },
  });
}
