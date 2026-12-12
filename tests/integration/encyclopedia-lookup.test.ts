import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const OWNER_ID = "lookup-owner";
const OTHER_USER_ID = "lookup-other";
let signedInUserId: string | null = OWNER_ID;

process.env.PGLITE_DATA_DIR = "memory://";
delete process.env.DATABASE_URL;

const services = vi.hoisted(() => ({
  enqueue: vi.fn(),
  downloadAttachment: vi.fn(),
  readLabelText: vi.fn(),
  cleanLabelText: vi.fn(),
  deleteAttachment: vi.fn(),
  renameAttachment: vi.fn(),
  safeBlobName: vi.fn(),
}));
vi.mock("../../packages/services/src/index", () => services);

vi.mock("../../packages/auth/src/index", () => ({
  currentUserId: async () => {
    if (!signedInUserId) throw new Error("no identity");
    return signedInUserId;
  },
}));

const [{ POST }, { GET }, db, domain, worker] = await Promise.all([
  import("../../apps/web/app/api/captures/[id]/lookup/route"),
  import("../../apps/web/app/api/captures/[id]/route"),
  import("@project/db"),
  import("@project/domain"),
  import("../../apps/worker/src/encyclopedia-lookup"),
]);

const QUOTE = "VERBATIM-QUOTE-niacinamide is used as a skin-conditioning agent";
const PAGE = "https://example.test/source";

type ItemInput = {
  sortOrder: number;
  rawToken: string;
  matchStatus: "matched" | "unknown" | "ambiguous";
  ingredientId?: string | null;
};

async function createCapture(options: {
  userId?: string;
  status?: "uploaded" | "extracted" | "parsed" | "failed";
  lookupStatus?: "idle" | "running" | "finished";
  lookupStartedAt?: Date | null;
  items?: ItemInput[];
} = {}) {
  const capture = await db.prisma.capture.create({
    data: {
      userId: options.userId ?? OWNER_ID,
      source: "camera",
      status: options.status ?? "parsed",
      lookupStatus: options.lookupStatus,
      lookupStartedAt: options.lookupStartedAt ?? undefined,
      items: options.items ? { create: options.items } : undefined,
    },
  });
  return capture.id;
}

function lookupRequest(captureId: string, body?: string) {
  return POST(
    new Request(`http://localhost/api/captures/${captureId}/lookup`, {
      method: "POST",
      body,
    }),
    { params: Promise.resolve({ id: captureId }) },
  );
}

function detailRequest(captureId: string) {
  return GET(
    new Request(`http://localhost/api/captures/${captureId}`),
    { params: Promise.resolve({ id: captureId }) },
  );
}

function proposal(options: {
  token: string;
  displayName: string;
  publisher?: string;
  url?: string;
  quote?: string;
  regulatory?: Record<string, unknown> | null;
  originSummary?: string;
}) {
  const url = options.url ?? PAGE;
  const quote = options.quote ?? QUOTE;
  return {
    token: options.token,
    displayName: options.displayName,
    originSummary: options.originSummary ?? "synthetic",
    manufacturerUse: "skin conditioning",
    profileSummary: "A form of vitamin B3 used in leave-on skin products.",
    evidence: {
      claimType: "function",
      summary: "Used as a cosmetic skin-conditioning agent.",
      publisher: options.publisher ?? "U.S. Food and Drug Administration",
      url,
      quote,
    },
    ...(options.regulatory === undefined
      ? {
        regulatory: {
          jurisdiction: "US",
          statusText: "Permitted as a cosmetic ingredient.",
          authority: "U.S. Food and Drug Administration",
          url,
          quote,
        },
      }
      : { regulatory: options.regulatory }),
  };
}

function pageResponse(text: string, status = 200): Response {
  return new Response(`<html><body><p>${text}</p></body>`, {
    status,
    headers: { "Content-Type": "text/html" },
  });
}

function modelResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(payload) } }],
  }), { status, headers: { "Content-Type": "application/json" } });
}

function stubFetch(options: {
  payload?: unknown;
  modelStatuses?: number[];
  pages?: Record<string, Response | "timeout">;
  modelBody?: Response;
}) {
  let modelCalls = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/chat/completions")) {
      modelCalls += 1;
      if (options.modelBody && modelCalls === 1 && !options.modelStatuses) return options.modelBody;
      const status = options.modelStatuses?.[modelCalls - 1] ?? 200;
      if (status === 429) return new Response("busy", { status: 429 });
      return modelResponse(options.payload ?? { ingredients: [] }, status);
    }
    const page = options.pages?.[url];
    if (page === "timeout") {
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error("missing abort signal"));
          return;
        }
        const onAbort = () => reject(signal.reason ?? new DOMException("timeout", "TimeoutError"));
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      });
    }
    if (page) return page;
    return new Response("missing", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function tableCounts() {
  return {
    ingredients: await db.prisma.ingredient.count(),
    aliases: await db.prisma.ingredientAlias.count(),
    profiles: await db.prisma.ingredientProfile.count(),
    evidence: await db.prisma.evidence.count(),
    regulatory: await db.prisma.regulatoryStatus.count(),
  };
}

beforeAll(async () => {
  await db.prisma.user.createMany({ data: [{ id: OWNER_ID }, { id: OTHER_USER_ID }] });
});

afterAll(async () => {
  await db.prisma.user.deleteMany({ where: { id: { in: [OWNER_ID, OTHER_USER_ID] } } });
  await db.prisma.$disconnect();
});

describe("POST /api/captures/:id/lookup", () => {
  beforeEach(() => {
    signedInUserId = OWNER_ID;
    services.enqueue.mockReset();
    services.enqueue.mockResolvedValue(undefined);
  });

  it("returns 401 when signed out", async () => {
    signedInUserId = null;
    const response = await lookupRequest("missing");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "a signed-in user is required" },
    });
    expect(services.enqueue).not.toHaveBeenCalled();
  });

  it("returns 404 for another user's capture", async () => {
    const captureId = await createCapture({ userId: OTHER_USER_ID });
    const response = await lookupRequest(captureId);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "CAPTURE_NOT_FOUND" } });
    expect(services.enqueue).not.toHaveBeenCalled();
  });

  it("returns 409 when the capture is not parsed and does not enqueue", async () => {
    const captureId = await createCapture({
      status: "uploaded",
      items: [{ sortOrder: 0, rawToken: "water", matchStatus: "unknown" }],
    });
    const response = await lookupRequest(captureId);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "CAPTURE_NOT_PARSED" } });
    expect(services.enqueue).not.toHaveBeenCalled();
  });

  it("returns idle and does not enqueue when every item is matched", async () => {
    const captureId = await createCapture({
      items: [{ sortOrder: 0, rawToken: "wheat", matchStatus: "matched" }],
    });
    const response = await lookupRequest(captureId);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ lookupStatus: "idle" });
    expect(services.enqueue).not.toHaveBeenCalled();
    const row = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(row?.lookupStatus).toBe("idle");
    expect(row?.lookupStartedAt).toBeNull();
  });

  it("enqueues one lookup for an unknown item and ignores an ambiguous item", async () => {
    const captureId = await createCapture({
      items: [
        { sortOrder: 0, rawToken: "niacinamide", matchStatus: "unknown" },
        { sortOrder: 1, rawToken: "mint", matchStatus: "ambiguous" },
      ],
    });
    const response = await lookupRequest(captureId);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ lookupStatus: "running" });
    expect(services.enqueue).toHaveBeenCalledTimes(1);
    expect(services.enqueue.mock.calls[0]).toEqual([
      "encyclopedia-lookup",
      { captureId, userId: OWNER_ID },
    ]);

    const detail = await detailRequest(captureId);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ id: captureId, lookupStatus: "running" });

    const idleId = await createCapture();
    const idle = await detailRequest(idleId);
    expect(idle.status).toBe(200);
    expect(await idle.json()).toMatchObject({ id: idleId, lookupStatus: "idle" });
  });

  it("returns 409 when a lookup is already inside the window", async () => {
    const captureId = await createCapture({
      items: [{ sortOrder: 0, rawToken: "panthenol", matchStatus: "unknown" }],
    });
    expect((await lookupRequest(captureId)).status).toBe(202);
    services.enqueue.mockClear();
    const response = await lookupRequest(captureId);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "LOOKUP_IN_PROGRESS" } });
    expect(services.enqueue).not.toHaveBeenCalled();
  });

  it("rejects a non-empty body", async () => {
    const captureId = await createCapture({
      items: [{ sortOrder: 0, rawToken: "water", matchStatus: "unknown" }],
    });
    const response = await lookupRequest(captureId, JSON.stringify({ token: "water" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "LOOKUP_BODY_NOT_ALLOWED" } });
    expect(services.enqueue).not.toHaveBeenCalled();
    const row = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(row?.lookupStatus).toBe("idle");
  });

  it("reclaims a running lookup older than 3 minutes", async () => {
    const captureId = await createCapture({
      lookupStatus: "running",
      lookupStartedAt: new Date(Date.now() - 4 * 60 * 1000),
      items: [{ sortOrder: 0, rawToken: "urea", matchStatus: "unknown" }],
    });
    const response = await lookupRequest(captureId);
    expect(response.status).toBe(202);
    expect(services.enqueue).toHaveBeenCalledTimes(1);
  });

  it("starts another lookup after finished when unknowns remain", async () => {
    const captureId = await createCapture({
      lookupStatus: "finished",
      items: [{ sortOrder: 0, rawToken: "allantoin", matchStatus: "unknown" }],
    });
    const response = await lookupRequest(captureId);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ lookupStatus: "running" });
    expect(services.enqueue).toHaveBeenCalledTimes(1);
  });

  it("reverts the claim when enqueue throws", async () => {
    const captureId = await createCapture({
      items: [{ sortOrder: 0, rawToken: "biotin", matchStatus: "unknown" }],
    });
    services.enqueue.mockRejectedValueOnce(new Error("queue down"));
    const response = await lookupRequest(captureId);
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { code: "LOOKUP_FAILED" } });
    const row = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(row?.lookupStatus).toBe("idle");
    expect(row?.lookupStartedAt).toBeNull();
  });
});

describe("runEncyclopediaLookup", () => {
  beforeEach(() => {
    process.env.LLM_BASE_URL = "http://llm.test/v1";
    process.env.OPENAI_API_KEY = "test-key";
    delete process.env.LLM_MODEL;
    vi.unstubAllGlobals();
  });

  async function runningCapture(rawToken: string) {
    return createCapture({
      lookupStatus: "running",
      lookupStartedAt: new Date(),
      items: [{ sortOrder: 0, rawToken, matchStatus: "unknown" }],
    });
  }

  it("writes encyclopedia rows when both quotes are on the page", async () => {
    const captureId = await runningCapture("niacinamide");
    const fetchMock = stubFetch({
      payload: { ingredients: [proposal({ token: "niacinamide", displayName: "Niacinamide" })] },
      pages: { [PAGE]: pageResponse(QUOTE) },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    const modelCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/chat/completions"));
    expect(modelCall?.[0]).toBe("http://llm.test/v1/chat/completions");
    const init = modelCall?.[1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer test-key" });
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "generate", temperature: 0 });

    const ingredient = await db.prisma.ingredient.findUnique({
      where: { slug: "niacinamide" },
      include: { aliases: true, profile: true, evidence: true, regulatoryStatuses: true },
    });
    expect(ingredient?.displayName).toBe("Niacinamide");
    expect(ingredient?.aliases).toEqual([
      expect.objectContaining({ name: "niacinamide", nameType: "common", normalized: "niacinamide" }),
    ]);
    expect(ingredient?.profile).toMatchObject({
      originSummary: "synthetic",
      manufacturerUse: "skin conditioning",
      summary: "A form of vitamin B3 used in leave-on skin products.",
    });
    expect(ingredient?.evidence).toHaveLength(1);
    expect(ingredient?.evidence[0]).toMatchObject({
      claimType: "function",
      sourceQuote: QUOTE,
      strength: "strong",
      publishedOn: null,
    });
    expect(ingredient?.regulatoryStatuses).toHaveLength(1);
    expect(ingredient?.regulatoryStatuses[0]?.jurisdiction).toBe("US");

    const item = await db.prisma.captureItem.findFirst({ where: { captureId } });
    expect(item).toMatchObject({ matchStatus: "matched", ingredientId: ingredient?.id });
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.lookupStatus).toBe("finished");

    const view = await domain.getCapture(OWNER_ID, captureId);
    const linked = view.items[0]?.ingredient;
    expect(linked?.profile?.summary).toBe("A form of vitamin B3 used in leave-on skin products.");
    expect(linked?.evidence).toEqual([
      expect.objectContaining({
        claimType: "function",
        summary: "Used as a cosmetic skin-conditioning agent.",
        publisher: "U.S. Food and Drug Administration",
        strength: "strong",
        publishedOn: null,
        sourceUrl: PAGE,
      }),
    ]);
    expect(linked?.regulatoryStatuses).toEqual([
      expect.objectContaining({
        jurisdiction: "US",
        statusText: "Permitted as a cosmetic ingredient.",
        authority: "U.S. Food and Drug Administration",
        sourceUrl: PAGE,
        asOfDate: new Date().toISOString().slice(0, 10),
      }),
    ]);
    expect(linked?.evidence[0]).not.toHaveProperty("sourceQuote");
    expect(linked?.regulatoryStatuses[0]).not.toHaveProperty("sourceQuote");
    expect(JSON.stringify(view)).not.toContain(QUOTE);
  });

  it("writes nothing when the evidence quote is absent", async () => {
    const captureId = await runningCapture("ghost");
    const ingredient = proposal({ token: "ghost", displayName: "Ghost" });
    const { quote: _quote, ...evidence } = ingredient.evidence;
    stubFetch({
      payload: { ingredients: [{ ...ingredient, evidence }] },
      pages: { [PAGE]: pageResponse(QUOTE) },
    });
    const before = await tableCounts();

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    expect(await tableCounts()).toEqual(before);
    const item = await db.prisma.captureItem.findFirst({ where: { captureId } });
    expect(item?.matchStatus).toBe("unknown");
    expect(item?.ingredientId).toBeNull();
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.lookupStatus).toBe("finished");
  });

  it("stores evidence without a regulatory row when the regulatory quote is not on the page", async () => {
    const captureId = await runningCapture("panthenol");
    const row = proposal({ token: "panthenol", displayName: "Panthenol" });
    stubFetch({
      payload: {
        ingredients: [{
          ...row,
          regulatory: { ...row.regulatory, quote: "this sentence is not on the page" },
        }],
      },
      pages: { [PAGE]: pageResponse(QUOTE) },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    const view = await domain.getCapture(OWNER_ID, captureId);
    expect(view.items[0]?.matchStatus).toBe("matched");
    expect(view.items[0]?.ingredient?.evidence).toHaveLength(1);
    expect(view.items[0]?.ingredient?.regulatoryStatuses).toEqual([]);
  });

  it("stores evidence without a regulatory row when regulatory is omitted", async () => {
    const captureId = await runningCapture("allantoin");
    stubFetch({
      payload: { ingredients: [proposal({ token: "allantoin", displayName: "Allantoin", regulatory: null })] },
      pages: { [PAGE]: pageResponse(QUOTE) },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    const view = await domain.getCapture(OWNER_ID, captureId);
    expect(view.items[0]?.ingredient?.evidence).toHaveLength(1);
    expect(view.items[0]?.ingredient?.regulatoryStatuses).toEqual([]);
  });

  it("stores strength from the publisher", async () => {
    const captureId = await createCapture({
      lookupStatus: "running",
      items: [
        { sortOrder: 0, rawToken: "fda-ing", matchStatus: "unknown" },
        { sortOrder: 1, rawToken: "journal-ing", matchStatus: "unknown" },
        { sortOrder: 2, rawToken: "trade-ing", matchStatus: "unknown" },
      ],
    });
    stubFetch({
      payload: {
        ingredients: [
          proposal({ token: "fda-ing", displayName: "Fda Ing", publisher: "FDA" }),
          proposal({ token: "journal-ing", displayName: "Journal Ing", publisher: "Journal of Food Science" }),
          proposal({ token: "trade-ing", displayName: "Trade Ing", publisher: "Trade Association" }),
        ],
      },
      pages: { [PAGE]: pageResponse(QUOTE) },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    const rows = await db.prisma.ingredient.findMany({
      where: { slug: { in: ["fda-ing", "journal-ing", "trade-ing"] } },
      include: { evidence: true },
      orderBy: { slug: "asc" },
    });
    expect(rows.map((row) => [row.slug, row.evidence[0]?.strength])).toEqual([
      ["fda-ing", "strong"],
      ["journal-ing", "moderate"],
      ["trade-ing", "limited"],
    ]);
  });

  it("keeps a valid ingredient object and leaves the invalid one unknown", async () => {
    const captureId = await createCapture({
      lookupStatus: "running",
      items: [
        { sortOrder: 0, rawToken: "kept", matchStatus: "unknown" },
        { sortOrder: 1, rawToken: "dropped", matchStatus: "unknown" },
      ],
    });
    const valid = proposal({ token: "kept", displayName: "Kept" });
    stubFetch({
      payload: { ingredients: [valid, { token: "dropped", displayName: "Dropped" }] },
      pages: { [PAGE]: pageResponse(QUOTE) },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    const items = await db.prisma.captureItem.findMany({
      where: { captureId },
      orderBy: { sortOrder: "asc" },
    });
    expect(items.map((item) => item.matchStatus)).toEqual(["matched", "unknown"]);
    expect(await db.prisma.ingredient.findUnique({ where: { slug: "dropped" } })).toBeNull();
  });

  it("writes nothing when the model body is not the ingredients object", async () => {
    const captureId = await runningCapture("nobody");
    const before = await tableCounts();
    stubFetch({
      modelBody: new Response(JSON.stringify({
        choices: [{ message: { content: "not json" } }],
      }), { status: 200 }),
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    expect(await tableCounts()).toEqual(before);
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.lookupStatus).toBe("finished");
  });

  it("retries the model once after 429 and then writes rows", async () => {
    const captureId = await runningCapture("retry-token");
    const fetchMock = stubFetch({
      modelStatuses: [429, 200],
      payload: { ingredients: [proposal({ token: "retry-token", displayName: "Retry Token" })] },
      pages: { [PAGE]: pageResponse(QUOTE) },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    const modelCalls = fetchMock.mock.calls.filter((call) => String(call[0]).endsWith("/chat/completions"));
    expect(modelCalls).toHaveLength(2);
    expect(await db.prisma.ingredient.findUnique({ where: { slug: "retry-token" } })).not.toBeNull();
  }, 25_000);

  it("finishes with no rows after two 429 responses", async () => {
    const captureId = await runningCapture("limited-token");
    const before = await tableCounts();
    const fetchMock = stubFetch({ modelStatuses: [429, 429] });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await tableCounts()).toEqual(before);
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.lookupStatus).toBe("finished");
  }, 25_000);

  it("does not call fetch when LLM_BASE_URL is unset", async () => {
    delete process.env.LLM_BASE_URL;
    const captureId = await runningCapture("unconfigured");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    expect(fetchMock).not.toHaveBeenCalled();
    const item = await db.prisma.captureItem.findFirst({ where: { captureId } });
    expect(item?.matchStatus).toBe("unknown");
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.lookupStatus).toBe("finished");
  });

  it("does not fetch a private address and leaves the token unknown", async () => {
    const captureId = await runningCapture("secret-token");
    const fetchMock = stubFetch({
      payload: {
        ingredients: [proposal({
          token: "secret-token",
          displayName: "Secret Token",
          url: "http://127.0.0.1/secret",
        })],
      },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("127.0.0.1"))).toBe(false);
    const item = await db.prisma.captureItem.findFirst({ where: { captureId } });
    expect(item?.matchStatus).toBe("unknown");
  });

  it("leaves the token unknown when the page returns 500 and does not download again", async () => {
    const captureId = await runningCapture("server-error");
    const fetchMock = stubFetch({
      payload: { ingredients: [proposal({ token: "server-error", displayName: "Server Error" })] },
      pages: { [PAGE]: pageResponse("nope", 500) },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    const pageCalls = fetchMock.mock.calls.filter((call) => String(call[0]) === PAGE);
    expect(pageCalls).toHaveLength(1);
    const item = await db.prisma.captureItem.findFirst({ where: { captureId } });
    expect(item?.matchStatus).toBe("unknown");
  });

  it("drops a token when the page download times out and does not download again", async () => {
    const captureId = await runningCapture("slow-page");
    const fetchMock = stubFetch({
      payload: { ingredients: [proposal({ token: "slow-page", displayName: "Slow Page" })] },
      pages: { [PAGE]: "timeout" },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    const pageCalls = fetchMock.mock.calls.filter((call) => String(call[0]) === PAGE);
    expect(pageCalls).toHaveLength(1);
    const item = await db.prisma.captureItem.findFirst({ where: { captureId } });
    expect(item?.matchStatus).toBe("unknown");
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.lookupStatus).toBe("finished");
  }, 25_000);

  it("leaves the token unknown when the display-name slug already exists", async () => {
    await db.prisma.ingredient.create({
      data: { slug: "taken-slug", displayName: "Taken Slug" },
    });
    const captureId = await runningCapture("fresh-token");
    const before = await tableCounts();
    stubFetch({
      payload: { ingredients: [proposal({ token: "fresh-token", displayName: "Taken Slug" })] },
      pages: { [PAGE]: pageResponse(QUOTE) },
    });

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    const item = await db.prisma.captureItem.findFirst({ where: { captureId } });
    expect(item).toMatchObject({ matchStatus: "unknown", ingredientId: null });
    expect(await tableCounts()).toEqual(before);
  });

  it("links an alias that already points at one ingredient and does not call the model", async () => {
    const existing = await db.prisma.ingredient.create({
      data: {
        slug: "glycerin",
        displayName: "Glycerin",
        aliases: { create: [{ name: "Glycerin", nameType: "common", normalized: "glycerin" }] },
      },
    });
    const before = await db.prisma.ingredient.count();
    const captureId = await runningCapture("Glycerin");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await worker.runEncyclopediaLookup(captureId, OWNER_ID);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.prisma.ingredient.count()).toBe(before);
    const item = await db.prisma.captureItem.findFirst({ where: { captureId } });
    expect(item).toMatchObject({ matchStatus: "matched", ingredientId: existing.id });
  });

  it("writes nothing when the message user does not own the capture", async () => {
    const captureId = await runningCapture("stolen");
    const before = await tableCounts();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await worker.runEncyclopediaLookup(captureId, OTHER_USER_ID);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await tableCounts()).toEqual(before);
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.lookupStatus).toBe("running");
    const item = await db.prisma.captureItem.findFirst({ where: { captureId } });
    expect(item?.matchStatus).toBe("unknown");
  });

  it("matches the kept name on a later capture without enqueueing a lookup", async () => {
    const captureId = await runningCapture("Tocopherol");
    stubFetch({
      payload: { ingredients: [proposal({ token: "Tocopherol", displayName: "Tocopherol" })] },
      pages: { [PAGE]: pageResponse(QUOTE) },
    });
    await worker.runEncyclopediaLookup(captureId, OWNER_ID);
    services.enqueue.mockClear();

    const next = await db.prisma.capture.create({
      data: { userId: OWNER_ID, source: "camera", status: "uploaded" },
    });
    const result = await domain.processCapture(
      OWNER_ID,
      next.id,
      "Tocopherol",
      async () => { throw new Error("no image"); },
      async () => null,
    );

    expect(result.items).toEqual([
      expect.objectContaining({ rawToken: "Tocopherol", matchStatus: "matched" }),
    ]);
    expect(await db.prisma.ingredient.count({ where: { slug: "tocopherol" } })).toBe(1);
    expect(services.enqueue).not.toHaveBeenCalled();
  });
});
