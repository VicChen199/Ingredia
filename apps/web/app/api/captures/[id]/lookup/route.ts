import { after } from "next/server";
import { currentUserId } from "@project/auth";
import {
  LookupError,
  claimEncyclopediaLookup,
  readEncyclopediaLookupTarget,
  runEncyclopediaLookup,
} from "@project/domain";
import { log } from "@project/log";
import { completeEncyclopediaClaims, completeEncyclopediaProfile, downloadCitationPage } from "@project/services";

export const dynamic = "force-dynamic";
export const maxDuration = 400;

type RouteContext = { params: Promise<{ id: string }> };

function errorResponse(code: string, message: string, status: number): Response {
  return Response.json({ error: { code, message } }, { status });
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  let userId: string;
  try {
    userId = await currentUserId();
  } catch {
    return errorResponse("UNAUTHENTICATED", "a signed-in user is required", 401);
  }

  const rawBody = await request.text();
  if (rawBody.trim()) {
    return errorResponse("LOOKUP_BODY_NOT_ALLOWED", "a request body is not allowed", 400);
  }

  const { id } = await context.params;
  log.info({ captureId: id }, "lookup: button request received");

  try {
    const target = await readEncyclopediaLookupTarget(id, userId);
    if (target === "idle") {
      log.info({ captureId: id }, "lookup: nothing to look up");
      return Response.json({ lookupStatus: "idle" });
    }
    const deadline = await claimEncyclopediaLookup(id, userId);
    if (!deadline) throw new LookupError("LOOKUP_IN_PROGRESS", 409, "a lookup is already running");
    after(() =>
      runEncyclopediaLookup(
        id,
        userId,
        completeEncyclopediaProfile,
        completeEncyclopediaClaims,
        downloadCitationPage,
      ).catch((error: unknown) => {
        log.error({ err: error, captureId: id }, "encyclopedia lookup failed");
      }),
    );
    return Response.json(
      { lookupStatus: "running", lookupDeadlineAt: deadline.toISOString() },
      { status: 202 },
    );
  } catch (error) {
    if (error instanceof LookupError) {
      log.info({ captureId: id, code: error.code }, "lookup: refused");
      return errorResponse(error.code, error.message, error.status);
    }
    log.error({ err: error, captureId: id }, "encyclopedia lookup failed");
    return errorResponse("LOOKUP_FAILED", "the lookup could not be started", 500);
  }

}
