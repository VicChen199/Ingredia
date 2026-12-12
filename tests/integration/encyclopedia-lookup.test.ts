import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const OWNER = "lookup-owner";
const OTHER = "lookup-other";
let signedInUserId: string | null = OWNER;

process.env.PGLITE_DATA_DIR = "memory://";
delete process.env.DATABASE_URL;

const QUOTE = "niacinamide is used as a skin-conditioning agent";
const PAGE = "https://example.test/niacinamide";
const PAGE_HTML = "<div><span>niacinamide</span>   is\nused as a skin-conditioning agent</div>";
const ENV_KEYS = ["LLM_BASE_URL", "OPENAI_API_KEY", "LLM_MODEL"] as const;

const services = vi.hoisted(() => ({
  completeEncyclopediaLookup: vi.fn(),
  downloadCitationPage: vi.fn(),
  useReal: (): void => {
    throw new Error("real encyclopedia lookup was not loaded");
  },
}));

vi.mock("../../packages/services/src/index", async () => {
  const actual = await vi.importActual<typeof import("../../packages/services/src/encyclopedia-lookup")>(
    "../../packages/services/src/encyclopedia-lookup",
  );
  services.useReal = () => {
    services.completeEncyclopediaLookup.mockImplementation(actual.completeEncyclopediaLookup);
    services.downloadCitationPage.mockImplementation(actual.downloadCitationPage);
  };
  services.useReal();
  const index = await vi.importActual<Record<string, unknown>>("../../packages/services/src/index");
  return {
    ...index,
    completeEncyclopediaLookup: services.completeEncyclopediaLookup,
    downloadCitationPage: services.downloadCitationPage,
  };
});

vi.mock("../../packages/auth/src/index", () => ({
  currentUserId: async () => {
    if (!signedInUserId) throw new Error("no identity");
    return signedInUserId;
  },
}));

const [{ POST }, { GET }, db, domain, realLookup] = await Promise.all([
  import("../../apps/web/app/api/captures/[id]/lookup/route"),
  import("../../apps/web/app/api/captures/[id]/route"),
  import("@project/db"),
  import("@project/domain"),
  import("../../packages/services/src/encyclopedia-lookup"),
]);

const fetchMock = vi.fn();

type ItemSeed = {
  rawToken: string;
  matchStatus: "matched" | "unknown" | "ambiguous";
  ingredientId?: string | null;
};

function proposal(
  token: string,
  patch: { displayName?: string; originSummary?: string; evidence?: Record<string, unknown>; regulatory?: Record<string, unknown> | null } = {},
) {
  const displayName = patch.displayName ?? (token === "Niacinamide" ? "Niacinamide" : token);
  return {
    token,
    displayName,
    originSummary: patch.originSummary ?? "synthetic",
    manufacturerUse: "skin conditioning",
    profileSummary: "A form of vitamin B3 used in leave-on skin products.",
    evidence: {
      claimType: "function",
      summary: "Used as a cosmetic skin-conditioning agent.",
      publisher: "U.S. Food and Drug Administration",
      url: PAGE,
      quote: QUOTE,
      ...patch.evidence,
    },
    regulatory: patch.regulatory === undefined ? {
      jurisdiction: "US",
      statusText: "Permitted as a cosmetic ingredient.",
      authority: "U.S. Food and Drug Administration",
      url: PAGE,
      quote: QUOTE,
    } : patch.regulatory,
  };
}

function chat(content: string, status = 200) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function html(body: string, status = 200) {
  return new Response(body, { status, headers: { "Content-Type": "text/html" } });
}

function configureModel() {
  process.env.LLM_BASE_URL = "https://llm.example/v1";
  process.env.OPENAI_API_KEY = "test-key";
  process.env.LLM_MODEL = "generate";
}

function stubFetch(ingredients: unknown, pageBody = PAGE_HTML, pageStatus = 200) {
  configureModel();
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).endsWith("/chat/completions")) return chat(JSON.stringify({ ingredients }));
    return html(pageBody, pageStatus);
  });
}

async function createCapture(options: {
  userId?: string;
  status?: "uploaded" | "extracted" | "parsed" | "failed";
  lookupStatus?: "idle" | "running" | "finished";
  lookupStartedAt?: Date | null;
  items?: ItemSeed[];
} = {}) {
  const items = options.items ?? [];
  return db.prisma.capture.create({
    data: {
      userId: options.userId ?? OWNER,
      source: "camera",
      status: options.status ?? "parsed",
      lookupStatus: options.lookupStatus,
      lookupStartedAt: options.lookupStartedAt ?? undefined,
      rawText: items.map((item) => item.rawToken).join(", "),
      items: {
        create: items.map((item, sortOrder) => ({
          sortOrder,
          rawToken: item.rawToken,
          matchStatus: item.matchStatus,
          ingredientId: item.ingredientId ?? null,
        })),
      },
    },
  });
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

function readDetail(captureId: string) {
  return GET(new Request(`http://localhost/api/captures/${captureId}`), {
    params: Promise.resolve({ id: captureId }),
  });
}

async function runLookup(captureId: string, userId = OWNER) {
  await domain.runEncyclopediaLookup(
    captureId,
    userId,
    realLookup.completeEncyclopediaLookup,
    realLookup.downloadCitationPage,
  );
}

beforeAll(async () => {
  await db.prisma.user.createMany({ data: [{ id: OWNER }, { id: OTHER }] });
});

afterAll(async () => {
  await db.prisma.user.deleteMany({ where: { id: { in: [OWNER, OTHER] } } });
  await db.prisma.$disconnect();
});

describe("POST /api/captures/:id/lookup", () => {
  beforeEach(() => {
    signedInUserId = OWNER;
    for (const key of ENV_KEYS) delete process.env[key];
    services.completeEncyclopediaLookup.mockReset();
    services.downloadCitationPage.mockReset();
    services.useReal();
    fetchMock.mockReset();
    fetchMock.mockImplementation(() => {
      throw new Error("unexpected fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function resetRows() {
    await db.prisma.captureItem.deleteMany();
    await db.prisma.favorite.deleteMany();
    await db.prisma.capture.deleteMany();
    await db.prisma.regulatoryStatus.deleteMany();
    await db.prisma.evidence.deleteMany();
    await db.prisma.ingredientFlag.deleteMany();
    await db.prisma.ingredientProfile.deleteMany();
    await db.prisma.ingredientAlias.deleteMany();
    await db.prisma.ingredient.deleteMany();
  }

  beforeEach(resetRows);

  it("returns 401 when signed out", async () => {
    signedInUserId = null;
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "a signed-in user is required" },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 404 for another user's capture", async () => {
    const capture = await createCapture({
      userId: OTHER,
      items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }],
    });

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "CAPTURE_NOT_FOUND", message: "capture not found" },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 409 when the capture is not parsed", async () => {
    const capture = await createCapture({
      status: "uploaded",
      items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }],
    });

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "CAPTURE_NOT_PARSED", message: "capture has not been parsed" },
    });
    const row = await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } });
    expect(row.status).toBe("uploaded");
    expect(row.lookupStatus).toBe("idle");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns idle when every item is matched", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Wheat", matchStatus: "matched" }] });

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ lookupStatus: "idle" });
    const row = await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } });
    expect(row.lookupStatus).toBe("idle");
    expect(row.lookupStartedAt).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the finished capture for an unknown item and leaves an ambiguous item", async () => {
    const capture = await createCapture({
      items: [
        { rawToken: "Niacinamide", matchStatus: "unknown" },
        { rawToken: "Mint", matchStatus: "ambiguous" },
      ],
    });
    const before = await readDetail(capture.id);
    expect(before.status).toBe(200);
    expect(await before.json()).toMatchObject({ lookupStatus: "idle", lookupStartedAt: null });
    stubFetch([proposal("Niacinamide")]);

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.lookupStatus).toBe("finished");
    expect(body.lookupStartedAt).toEqual(expect.any(String));
    expect(body.items.map((item: { rawToken: string; matchStatus: string; ingredient: { displayName?: string } | null }) => [
      item.rawToken,
      item.matchStatus,
      item.ingredient?.displayName ?? null,
    ])).toEqual([
      ["Niacinamide", "matched", "Niacinamide"],
      ["Mint", "ambiguous", null],
    ]);
    expect(body.items[0].ingredient.evidence[0].sourceUrl).toBe(PAGE);
    expect(body.items[0].ingredient.regulatoryStatuses).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("sourceQuote");
    expect(JSON.stringify(body)).not.toContain(QUOTE);
    const modelCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/chat/completions"));
    const modelBody = JSON.parse(modelCall?.[1].body as string);
    expect(JSON.parse(modelBody.messages.at(-1).content).tokens).toEqual(["Niacinamide"]);
    const after = await readDetail(capture.id);
    expect(await after.json()).toMatchObject({ lookupStatus: "finished" });
  });

  it("returns 409 when a lookup is already inside the window", async () => {
    const capture = await createCapture({
      lookupStatus: "running",
      lookupStartedAt: new Date(),
      items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }],
    });

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "LOOKUP_IN_PROGRESS", message: "a lookup is already running" },
    });
    const row = await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } });
    expect(row.lookupStatus).toBe("running");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a non-empty body", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });

    const response = await lookupRequest(capture.id, "{\"text\":\"Niacinamide\"}");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { code: "LOOKUP_BODY_NOT_ALLOWED", message: "a request body is not allowed" },
    });
    const row = await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } });
    expect(row.lookupStatus).toBe("idle");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reclaims a running lookup older than 3 minutes", async () => {
    const capture = await createCapture({
      lookupStatus: "running",
      lookupStartedAt: new Date(Date.now() - 3 * 60 * 1000 - 5_000),
      items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }],
    });
    stubFetch([proposal("Niacinamide")]);

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      lookupStatus: "finished",
      items: [expect.objectContaining({ rawToken: "Niacinamide", matchStatus: "matched" })],
    });
  });

  it("starts another lookup after finished when unknowns remain", async () => {
    const capture = await createCapture({
      lookupStatus: "finished",
      lookupStartedAt: new Date(),
      items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }],
    });
    stubFetch([proposal("Niacinamide")]);

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.lookupStatus).toBe("finished");
    expect(body.items[0]).toMatchObject({ rawToken: "Niacinamide", matchStatus: "matched" });
  });

  it("returns 500 when the lookup throws after finishing", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    process.env.LLM_BASE_URL = "https://llm.example/v1";
    services.completeEncyclopediaLookup.mockResolvedValue([proposal("Niacinamide")]);
    services.downloadCitationPage.mockRejectedValue(new Error("download failed"));

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "LOOKUP_FAILED", message: "the lookup could not be finished" },
    });
    const row = await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } });
    expect(row.lookupStatus).toBe("finished");
    expect(await db.prisma.ingredient.count()).toBe(0);
  });
});

describe("runEncyclopediaLookup", () => {
  beforeEach(async () => {
    for (const key of ENV_KEYS) delete process.env[key];
    fetchMock.mockReset();
    fetchMock.mockImplementation(() => {
      throw new Error("unexpected fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    await db.prisma.captureItem.deleteMany();
    await db.prisma.favorite.deleteMany();
    await db.prisma.capture.deleteMany();
    await db.prisma.regulatoryStatus.deleteMany();
    await db.prisma.evidence.deleteMany();
    await db.prisma.ingredientFlag.deleteMany();
    await db.prisma.ingredientProfile.deleteMany();
    await db.prisma.ingredientAlias.deleteMany();
    await db.prisma.ingredient.deleteMany();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("writes encyclopedia rows when both quotes are on the page", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide")]);

    await runLookup(capture.id);

    const [modelUrl, modelInit] = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/chat/completions"))!;
    expect(modelUrl).toBe("https://llm.example/v1/chat/completions");
    expect(modelInit.headers.Authorization).toBe("Bearer test-key");
    const modelBody = JSON.parse(modelInit.body);
    expect(modelBody).toMatchObject({ model: "generate", temperature: 0 });
    expect(JSON.parse(modelBody.messages.at(-1).content).tokens).toEqual(["Niacinamide"]);
    const pageCalls = fetchMock.mock.calls.filter((call) => !String(call[0]).endsWith("/chat/completions"));
    expect(pageCalls).toHaveLength(1);
    expect(pageCalls[0]?.[1]).toMatchObject({ redirect: "manual" });

    const item = await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } });
    expect(item.matchStatus).toBe("matched");
    const ingredient = await db.prisma.ingredient.findUniqueOrThrow({
      where: { id: item.ingredientId! },
      include: { aliases: true, profile: true, evidence: true, regulatoryStatuses: true, flags: true },
    });
    expect(ingredient.flags).toEqual([]);
    expect(ingredient.slug).toBe("niacinamide");
    expect(ingredient.displayName).toBe("Niacinamide");
    expect(ingredient.profile).toMatchObject({
      originSummary: "synthetic",
      manufacturerUse: "skin conditioning",
      summary: "A form of vitamin B3 used in leave-on skin products.",
    });
    expect(ingredient.aliases).toEqual([
      expect.objectContaining({ name: "Niacinamide", nameType: "common", normalized: "niacinamide" }),
    ]);
    expect(ingredient.evidence).toEqual([
      expect.objectContaining({
        claimType: "function",
        sourceQuote: QUOTE,
        sourceUrl: PAGE,
        publisher: "U.S. Food and Drug Administration",
        strength: "strong",
        publishedOn: null,
      }),
    ]);
    expect(ingredient.regulatoryStatuses).toEqual([
      expect.objectContaining({
        jurisdiction: "US",
        statusText: "Permitted as a cosmetic ingredient.",
        authority: "U.S. Food and Drug Administration",
        sourceQuote: QUOTE,
        sourceUrl: PAGE,
      }),
    ]);
    expect(ingredient.regulatoryStatuses[0]?.asOfDate.toISOString().slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
    const view = await domain.getCapture(OWNER, capture.id);
    expect(view.lookupStatus).toBe("finished");
    expect(JSON.stringify(view)).not.toContain("sourceQuote");
  });

  it("writes nothing when the evidence quote is absent", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    const row = proposal("Niacinamide");
    delete (row.evidence as { quote?: string }).quote;
    stubFetch([row]);

    await runLookup(capture.id);

    expect(await db.prisma.ingredient.count()).toBe(0);
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "unknown",
      ingredientId: null,
    });
    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
  });

  it("stores evidence without a regulatory row when the regulatory quote is not on the page", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide", {
      regulatory: {
        jurisdiction: "US",
        statusText: "Permitted as a cosmetic ingredient.",
        authority: "U.S. Food and Drug Administration",
        url: PAGE,
        quote: "this regulatory sentence is not on the page",
      },
    })]);

    await runLookup(capture.id);

    const item = await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } });
    expect(item.matchStatus).toBe("matched");
    expect(await db.prisma.evidence.count({ where: { ingredientId: item.ingredientId! } })).toBe(1);
    expect(await db.prisma.regulatoryStatus.count({ where: { ingredientId: item.ingredientId! } })).toBe(0);
  });

  it("stores evidence without a regulatory row when regulatory is omitted", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide", { regulatory: null })]);

    await runLookup(capture.id);

    const item = await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } });
    expect(item.matchStatus).toBe("matched");
    expect(await db.prisma.regulatoryStatus.count({ where: { ingredientId: item.ingredientId! } })).toBe(0);
    expect(await db.prisma.evidence.count({ where: { ingredientId: item.ingredientId! } })).toBe(1);
  });

  it("stores strength from the publisher", async () => {
    const rows = [
      { token: "Retinol", publisher: "FDA", strength: "strong", quote: "retinol quote is present" },
      { token: "Peptide", publisher: "Journal of Food Science", strength: "moderate", quote: "peptide quote is present" },
      { token: "Mica", publisher: "Trade Association", strength: "limited", quote: "mica quote is present" },
    ] as const;
    const capture = await createCapture({
      items: rows.map((row) => ({ rawToken: row.token, matchStatus: "unknown" as const })),
    });
    stubFetch(
      rows.map((row) => proposal(row.token, {
        regulatory: null,
        evidence: { publisher: row.publisher, quote: row.quote, url: PAGE },
      })),
      rows.map((row) => `<p>${row.quote}</p>`).join(" "),
    );

    await runLookup(capture.id);

    const stored = await db.prisma.evidence.findMany({ orderBy: { publisher: "asc" } });
    expect(stored.map((row) => [row.publisher, row.strength])).toEqual([
      ["FDA", "strong"],
      ["Journal of Food Science", "moderate"],
      ["Trade Association", "limited"],
    ]);
  });

  it("keeps a valid ingredient object and leaves the invalid one unknown", async () => {
    const capture = await createCapture({
      items: [
        { rawToken: "Niacinamide", matchStatus: "unknown" },
        { rawToken: "Mystery", matchStatus: "unknown" },
      ],
    });
    stubFetch([
      proposal("Niacinamide"),
      proposal("Mystery", { displayName: "Mystery", originSummary: "nope" }),
    ]);

    await runLookup(capture.id);

    const stored = await db.prisma.captureItem.findMany({
      where: { captureId: capture.id },
      orderBy: { sortOrder: "asc" },
    });
    expect(stored.map((item) => [item.rawToken, item.matchStatus])).toEqual([
      ["Niacinamide", "matched"],
      ["Mystery", "unknown"],
    ]);
    expect(await db.prisma.ingredient.count()).toBe(1);
  });

  it("writes nothing when the model body is not the ingredients object", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    configureModel();
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) return chat(JSON.stringify({ note: true }));
      return html(PAGE_HTML);
    });

    await runLookup(capture.id);

    expect(await db.prisma.ingredient.count()).toBe(0);
    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
    expect(fetchMock.mock.calls.every((call) => String(call[0]).endsWith("/chat/completions"))).toBe(true);
  });

  it("retries the model once after 429 and then writes rows", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    configureModel();
    let modelCalls = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) {
        modelCalls += 1;
        if (modelCalls === 1) return new Response("slow down", { status: 429 });
        return chat(JSON.stringify({ ingredients: [proposal("Niacinamide")] }));
      }
      return html(PAGE_HTML);
    });

    await runLookup(capture.id);

    expect(modelCalls).toBe(2);
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "matched",
    });
  }, 20_000);

  it("finishes with no rows after two 429 responses", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    configureModel();
    let modelCalls = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) {
        modelCalls += 1;
        return new Response("slow down", { status: 429 });
      }
      throw new Error("page should not be fetched");
    });

    await runLookup(capture.id);

    expect(modelCalls).toBe(2);
    expect(await db.prisma.ingredient.count()).toBe(0);
    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
  }, 20_000);

  it("does not call fetch when LLM_BASE_URL is unset", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });

    await runLookup(capture.id);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.prisma.ingredient.count()).toBe(0);
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "unknown",
    });
    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
  });

  it("does not fetch a private address and leaves the token unknown", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide", {
      regulatory: null,
      evidence: { url: "http://10.0.0.8/niacinamide" },
    })]);

    await runLookup(capture.id);

    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      "https://llm.example/v1/chat/completions",
    ]);
    expect(await db.prisma.ingredient.count()).toBe(0);
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "unknown",
    });
  });

  it("leaves the token unknown when the page returns 500 and does not download again", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    configureModel();
    const pageUrls: string[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) {
        return chat(JSON.stringify({ ingredients: [proposal("Niacinamide")] }));
      }
      pageUrls.push(String(url));
      return html("missing", 500);
    });

    await runLookup(capture.id);

    expect(pageUrls).toEqual([PAGE]);
    expect(await db.prisma.ingredient.count()).toBe(0);
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "unknown",
    });
  });

  it("drops a token when the page download times out and does not download again", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    configureModel();
    const pageUrls: string[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) {
        return chat(JSON.stringify({ ingredients: [proposal("Niacinamide")] }));
      }
      pageUrls.push(String(url));
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });

    await runLookup(capture.id);

    expect(pageUrls).toEqual([PAGE]);
    expect(await db.prisma.ingredient.count()).toBe(0);
    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
  });

  it("leaves the token unknown when the display-name slug already exists", async () => {
    await db.prisma.ingredient.create({
      data: { id: "lookup-existing", slug: "niacinamide", displayName: "Existing" },
    });
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide")]);

    await runLookup(capture.id);

    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "unknown",
      ingredientId: null,
    });
    expect(await db.prisma.evidence.count({ where: { ingredientId: "lookup-existing" } })).toBe(0);
    expect(await db.prisma.ingredientAlias.count({ where: { ingredientId: "lookup-existing" } })).toBe(0);
    expect(await db.prisma.ingredient.count({ where: { slug: "niacinamide" } })).toBe(1);
  });

  it("links an alias that already points at one ingredient and does not call the model", async () => {
    await db.prisma.ingredient.create({
      data: {
        id: "lookup-known",
        slug: "known-niacinamide",
        displayName: "Niacinamide",
        aliases: { create: { name: "Niacinamide", nameType: "common", normalized: "niacinamide" } },
      },
    });
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    process.env.LLM_BASE_URL = "https://llm.example/v1";

    await runLookup(capture.id);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "matched",
      ingredientId: "lookup-known",
    });
    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
  });

  it("writes nothing when the message user does not own the capture", async () => {
    const startedAt = new Date("2026-01-01T00:00:00.000Z");
    const capture = await createCapture({
      lookupStatus: "running",
      lookupStartedAt: startedAt,
      items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }],
    });
    process.env.LLM_BASE_URL = "https://llm.example/v1";

    await runLookup(capture.id, OTHER);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.prisma.ingredient.count()).toBe(0);
    const row = await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } });
    expect(row.lookupStatus).toBe("running");
    expect(row.lookupStartedAt?.toISOString()).toBe(startedAt.toISOString());
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "unknown",
    });
  });

  it("matches the kept name on a later capture without a second lookup", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide")]);
    await runLookup(capture.id);
    const linked = await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } });
    const later = await db.prisma.capture.create({
      data: { userId: OWNER, source: "camera", status: "uploaded" },
    });

    const processed = await domain.processCapture(
      OWNER,
      later.id,
      "Niacinamide",
      async () => "",
      async () => null,
    );

    expect(processed.items).toEqual([
      expect.objectContaining({
        rawToken: "Niacinamide",
        matchStatus: "matched",
        ingredientId: linked.ingredientId,
      }),
    ]);
  });

  it("rejects when the download throws and leaves lookupStatus finished", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    process.env.LLM_BASE_URL = "https://llm.example/v1";

    await expect(domain.runEncyclopediaLookup(
      capture.id,
      OWNER,
      async () => [proposal("Niacinamide")],
      async () => {
        throw new Error("download failed");
      },
    )).rejects.toThrow("download failed");

    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
    expect(await db.prisma.ingredient.count()).toBe(0);
  });
});
