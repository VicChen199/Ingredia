// POST /api/captures/:id/lookup claims one encyclopedia lookup.
// The worker fills unknown items; this route only claims and enqueues.
import { currentUserId } from "@project/auth";
import {
  LookupError,
  claimEncyclopediaLookup,
  revertEncyclopediaLookupClaim,
} from "@project/domain";
import { log } from "@project/log";
import { enqueue } from "@project/services";

export const dynamic = "force-dynamic";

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
    return errorResponse("LOOKUP_BODY_NOT_ALLOWED", "this route does not accept a body", 400);
  }

  const { id } = await context.params;

  let claim;
  try {
    claim = await claimEncyclopediaLookup(userId, id);
  } catch (error) {
    if (error instanceof LookupError) {
      return errorResponse(error.code, error.message, error.status);
    }
    log.error({ err: error, captureId: id }, "encyclopedia lookup claim failed");
    return errorResponse("LOOKUP_FAILED", "the lookup could not be started", 500);
  }

  if (claim.lookupStatus === "idle") {
    return Response.json({ lookupStatus: "idle" }, { status: 200 });
  }

  try {
    await enqueue("encyclopedia-lookup", { captureId: id, userId });
  } catch (error) {
    log.error({ err: error, captureId: id }, "encyclopedia lookup enqueue failed");
    try {
      await revertEncyclopediaLookupClaim(userId, id, claim);
    } catch (revertError) {
      log.error({ err: revertError, captureId: id }, "encyclopedia lookup claim revert failed");
    }
    return errorResponse("LOOKUP_FAILED", "the lookup could not be started", 500);
  }

  return Response.json({ lookupStatus: "running" }, { status: 202 });
}
