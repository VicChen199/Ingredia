import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const OWNER = "lookup-owner";
const OTHER = "lookup-other";
let signedInUserId: string | null = OWNER;

process.env.PGLITE_DATA_DIR = "memory://";
delete process.env.DATABASE_URL;

const QUOTE = "niacinamide is used as a skin-conditioning agent";
const PAGE = "https://example.test/niacinamide";
const PAGE_HTML = "<div><span>niacinamide</span>   is\nused as a skin-conditioning agent</div>";
const ENV_KEYS = [
  "LLM_BASE_URL",
  "OPENAI_API_KEY",
  "LLM_MODEL",
  "LOOKUP_LLM_BASE_URL",
  "LOOKUP_OPENAI_API_KEY",
  "LOOKUP_LLM_MODEL",
] as const;

const services = vi.hoisted(() => ({
  completeEncyclopediaProfile: vi.fn(),
  completeEncyclopediaClaims: vi.fn(),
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
    services.completeEncyclopediaProfile.mockImplementation(actual.completeEncyclopediaProfile);
    services.completeEncyclopediaClaims.mockImplementation(actual.completeEncyclopediaClaims);
    services.downloadCitationPage.mockImplementation(actual.downloadCitationPage);
  };
  services.useReal();
  const index = await vi.importActual<Record<string, unknown>>("../../packages/services/src/index");
  return {
    ...index,
    completeEncyclopediaProfile: services.completeEncyclopediaProfile,
    completeEncyclopediaClaims: services.completeEncyclopediaClaims,
    downloadCitationPage: services.downloadCitationPage,
  };
});

vi.mock("../../packages/auth/src/index", () => ({
  currentUserId: async () => {
    if (!signedInUserId) throw new Error("no identity");
    return signedInUserId;
  },
}));

const scheduledAfter = vi.hoisted(() => ({
  tasks: [] as Array<() => unknown>,
}));

vi.mock("next/server", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("next/server");
  return {
    ...actual,
    after(task: () => unknown) {
      scheduledAfter.tasks.push(task);
    },
  };
});

const [{ POST, maxDuration }, { GET }, db, domain, realLookup] = await Promise.all([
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
  patch: {
    displayName?: string;
    originSummary?: string;
    evidence?: Record<string, unknown>;
    regulatory?: Record<string, unknown> | null;
    flags?: unknown;
  } = {},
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
      ...patch.evidence,
    },
    regulatory: patch.regulatory === undefined ? {
      jurisdiction: "US",
      statusText: "Permitted as a cosmetic ingredient.",
      authority: "U.S. Food and Drug Administration",
      url: PAGE,
    } : patch.regulatory,
    ...("flags" in patch ? { flags: patch.flags } : {}),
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
  lookupDeadlineAt?: Date | null;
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
      lookupDeadlineAt: options.lookupDeadlineAt ?? undefined,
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

async function flushAfter() {
  const tasks = scheduledAfter.tasks.splice(0);
  for (const task of tasks) await task();
}

async function runLookup(captureId: string, userId = OWNER) {
  await domain.runEncyclopediaLookup(
    captureId,
    userId,
    realLookup.completeEncyclopediaProfile,
    realLookup.completeEncyclopediaClaims,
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
    scheduledAfter.tasks.length = 0;
    signedInUserId = OWNER;
    for (const key of ENV_KEYS) delete process.env[key];
    services.completeEncyclopediaProfile.mockReset();
    services.completeEncyclopediaClaims.mockReset();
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
    expect(scheduledAfter.tasks).toHaveLength(0);
  });

  it("caps this route at the reclaim window for 10 tokens", () => {
    expect(maxDuration).toBe(400);
    expect(maxDuration).toBe(domain.reclaimMs(10) / 1000);
  });

  it("returns 202 and finishes the capture after the response", async () => {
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

    expect(response.status).toBe(202);
    const started = await response.json();
    expect(started.lookupStatus).toBe("running");
    expect(started.lookupDeadlineAt).toEqual(expect.any(String));
    const claimed = await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } });
    expect(claimed.lookupStatus).toBe("running");
    expect(claimed.lookupDeadlineAt?.getTime()).toBe(claimed.lookupStartedAt!.getTime() + domain.reclaimMs(1));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(scheduledAfter.tasks).toHaveLength(1);

    await flushAfter();

    const detail = await readDetail(capture.id);
    expect(detail.status).toBe(200);
    const body = await detail.json();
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
  });

  it("returns 409 when a lookup is already inside the window", async () => {
    const capture = await createCapture({
      lookupStatus: "running",
      lookupStartedAt: new Date(Date.now() - 60_000),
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
    expect(scheduledAfter.tasks).toHaveLength(0);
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

  it("reclaims a running lookup with no deadline once the cap has passed", async () => {
    const capture = await createCapture({
      lookupStatus: "running",
      lookupStartedAt: new Date(Date.now() - domain.LOOKUP_RECLAIM_CAP_MS - 5_000),
      items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }],
    });
    stubFetch([proposal("Niacinamide")]);

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(202);
    await flushAfter();
    const detail = await readDetail(capture.id);
    expect(await detail.json()).toMatchObject({
      lookupStatus: "finished",
      items: [expect.objectContaining({ rawToken: "Niacinamide", matchStatus: "matched" })],
    });
  });

  it("reclaims a running lookup whose deadline has passed", async () => {
    const capture = await createCapture({
      lookupStatus: "running",
      lookupStartedAt: new Date(),
      lookupDeadlineAt: new Date(Date.now() - 5_000),
      items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }],
    });
    stubFetch([proposal("Niacinamide")]);

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(202);
    const started = await response.json();
    expect(started.lookupStatus).toBe("running");
    expect(Date.parse(started.lookupDeadlineAt)).toBeGreaterThan(Date.now());
    await flushAfter();
    const detail = await readDetail(capture.id);
    expect(await detail.json()).toMatchObject({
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

    expect(response.status).toBe(202);
    expect((await response.json()).lookupStatus).toBe("running");
    await flushAfter();
    const detail = await readDetail(capture.id);
    const body = await detail.json();
    expect(body.lookupStatus).toBe("finished");
    expect(body.items[0]).toMatchObject({ rawToken: "Niacinamide", matchStatus: "matched" });
  });

  it("returns 202 when the scheduled lookup throws and leaves lookupStatus finished", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    process.env.LLM_BASE_URL = "https://llm.example/v1";
    services.completeEncyclopediaProfile.mockResolvedValue([proposal("Niacinamide")]);
    services.completeEncyclopediaClaims.mockResolvedValue([proposal("Niacinamide")]);
    services.downloadCitationPage.mockRejectedValue(new Error("download failed"));

    const response = await lookupRequest(capture.id);

    expect(response.status).toBe(202);
    expect((await response.json()).lookupStatus).toBe("running");
    const claimed = await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } });
    expect(claimed.lookupStatus).toBe("running");
    await flushAfter();
    const row = await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } });
    expect(row.lookupStatus).toBe("finished");
    expect(await db.prisma.ingredient.count()).toBe(1);
    expect(await db.prisma.ingredientAlias.count()).toBe(0);
    expect(await db.prisma.evidence.count()).toBe(0);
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
    await db.prisma.userPreference.deleteMany();
    await db.prisma.ingredientFlag.deleteMany();
    await db.prisma.ingredientProfile.deleteMany();
    await db.prisma.ingredientAlias.deleteMany();
    await db.prisma.ingredient.deleteMany();
    await db.prisma.preferenceFlag.deleteMany();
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
    expect(modelBody).toMatchObject({ model: "generate" });
    expect(modelBody).not.toHaveProperty("temperature");
    expect(modelBody.messages[0].content).toContain('"originSummary":"synthetic"');
    expect(modelBody.messages[0].content).not.toContain('"quote"');
    expect(JSON.parse(modelBody.messages.at(-1).content)).toEqual({
      tokens: ["Niacinamide"],
      catalog: [],
    });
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

  it("keeps the preview when the page does not name the ingredient", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide")], "<p>Water is a solvent.</p>");

    await runLookup(capture.id);

    expect(await db.prisma.ingredient.count()).toBe(1);
    expect(await db.prisma.ingredientAlias.count()).toBe(0);
    expect(await db.prisma.evidence.count()).toBe(0);
    const item = await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } });
    expect(item).toMatchObject({ matchStatus: "matched" });
    expect(item.ingredientId).toEqual(expect.any(String));
    const ingredient = await db.prisma.ingredient.findUniqueOrThrow({
      where: { id: item.ingredientId! },
      include: { profile: true },
    });
    expect(ingredient.profile?.summary).toBe("A form of vitamin B3 used in leave-on skin products.");
    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
  });

  it("stores the page sentence and ignores a quote the model invented", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch(
      [proposal("Niacinamide", {
        regulatory: null,
        evidence: { quote: "this sentence was not on the page" },
      })],
      "<p>Intro.</p> <p>Niacinamide is a form of vitamin B3.</p>",
    );

    await runLookup(capture.id);

    const evidence = await db.prisma.evidence.findFirstOrThrow();
    expect(evidence.sourceQuote).toBe("Niacinamide is a form of vitamin B3.");
    expect(evidence.sourceUrl).toBe(PAGE);
  });

  it("stores a sentence that matches the display name when the label token is absent", async () => {
    const capture = await createCapture({ items: [{ rawToken: "BHT", matchStatus: "unknown" }] });
    stubFetch(
      [proposal("BHT", { displayName: "Butylated hydroxytoluene", regulatory: null })],
      "<p>Butylated hydroxytoluene is an antioxidant.</p>",
    );

    await runLookup(capture.id);

    const evidence = await db.prisma.evidence.findFirstOrThrow();
    expect(evidence.sourceQuote).toBe("Butylated hydroxytoluene is an antioxidant.");
  });

  it("copies a bounded window when the naming sentence is longer than 400 characters", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    const sentence = `${"alpha ".repeat(80)}Niacinamide ${"omega ".repeat(80)}end.`;
    stubFetch([proposal("Niacinamide", { regulatory: null })], `<p>${sentence}</p>`);

    await runLookup(capture.id);

    const evidence = await db.prisma.evidence.findFirstOrThrow();
    expect(evidence.sourceQuote.length).toBeLessThanOrEqual(400);
    expect(evidence.sourceQuote).toContain("Niacinamide");
    expect(sentence.replace(/\s+/g, " ").trim()).toContain(evidence.sourceQuote);
  });

  it("stores evidence without a regulatory row when the regulatory page does not name the ingredient", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    const regulatoryUrl = "https://example.test/rules";
    configureModel();
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) {
        return chat(JSON.stringify({
          ingredients: [proposal("Niacinamide", {
            regulatory: {
              jurisdiction: "US",
              statusText: "Permitted as a cosmetic ingredient.",
              authority: "U.S. Food and Drug Administration",
              url: regulatoryUrl,
            },
          })],
        }));
      }
      if (String(url) === regulatoryUrl) return html("<p>Permitted additives are listed here.</p>");
      return html(PAGE_HTML);
    });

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
        evidence: { publisher: row.publisher, url: PAGE },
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

    expect(modelCalls).toBe(3);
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

  it("sends the lookup to LOOKUP_ settings when those are set", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    configureModel();
    process.env.LOOKUP_LLM_BASE_URL = "https://api.openai.com/v1";
    process.env.LOOKUP_OPENAI_API_KEY = "personal-key";
    process.env.LOOKUP_LLM_MODEL = "gpt-4o-mini";
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) return chat(JSON.stringify({ ingredients: [] }));
      throw new Error("page should not be fetched");
    });

    await runLookup(capture.id);

    const [modelUrl, modelInit] = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/chat/completions"))!;
    expect(modelUrl).toBe("https://api.openai.com/v1/chat/completions");
    expect(modelInit.headers.Authorization).toBe("Bearer personal-key");
    expect(JSON.parse(modelInit.body).model).toBe("gpt-4o-mini");
    expect(await db.prisma.ingredient.count()).toBe(0);
  });

  it("uses a shared setting when its LOOKUP_ name is blank", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    configureModel();
    process.env.LOOKUP_LLM_BASE_URL = "  ";
    process.env.LOOKUP_OPENAI_API_KEY = "";
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) return chat(JSON.stringify({ ingredients: [] }));
      throw new Error("page should not be fetched");
    });

    await runLookup(capture.id);

    const [modelUrl, modelInit] = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/chat/completions"))!;
    expect(modelUrl).toBe("https://llm.example/v1/chat/completions");
    expect(modelInit.headers.Authorization).toBe("Bearer test-key");
    expect(JSON.parse(modelInit.body).model).toBe("generate");
  });

  it("calls the model when only LOOKUP_LLM_BASE_URL is set", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    process.env.LOOKUP_LLM_BASE_URL = "https://api.openai.com/v1";
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) return chat(JSON.stringify({ ingredients: [] }));
      throw new Error("page should not be fetched");
    });

    await runLookup(capture.id);

    const [modelUrl, modelInit] = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/chat/completions"))!;
    expect(modelUrl).toBe("https://api.openai.com/v1/chat/completions");
    expect(modelInit.headers.Authorization).toBeUndefined();
    expect(JSON.parse(modelInit.body).model).toBe("generate");
  });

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

  it("does not fetch a private address and marks the preview matched", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide", {
      regulatory: null,
      evidence: { url: "http://10.0.0.8/niacinamide" },
    })]);

    await runLookup(capture.id);

    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      "https://llm.example/v1/chat/completions",
      "https://llm.example/v1/chat/completions",
    ]);
    expect(await db.prisma.ingredient.count()).toBe(1);
    expect(await db.prisma.ingredientAlias.count()).toBe(0);
    expect(await db.prisma.evidence.count()).toBe(0);
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "matched",
    });
  });

  it("marks the preview matched when the page returns 500 and does not download again", async () => {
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
    expect(await db.prisma.ingredient.count()).toBe(1);
    expect(await db.prisma.ingredientAlias.count()).toBe(0);
    expect(await db.prisma.evidence.count()).toBe(0);
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "matched",
    });
  });

  it("follows one redirect and stores the sentence from the final page", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    const finalUrl = "https://example.test/landed";
    configureModel();
    const pageUrls: string[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) {
        return chat(JSON.stringify({ ingredients: [proposal("Niacinamide", { regulatory: null })] }));
      }
      pageUrls.push(String(url));
      if (String(url) === PAGE) {
        return new Response(null, { status: 301, headers: { Location: "/landed" } });
      }
      return html(PAGE_HTML);
    });

    await runLookup(capture.id);

    expect(pageUrls).toEqual([PAGE, finalUrl]);
    const evidence = await db.prisma.evidence.findFirstOrThrow();
    expect(evidence.sourceUrl).toBe(finalUrl);
    expect(evidence.sourceQuote).toBe(QUOTE);
  });

  it("does not fetch a citation redirect that points at a private address", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    configureModel();
    const pageUrls: string[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) {
        return chat(JSON.stringify({ ingredients: [proposal("Niacinamide", { regulatory: null })] }));
      }
      pageUrls.push(String(url));
      return new Response(null, { status: 302, headers: { Location: "http://10.0.0.8/secret" } });
    });

    await runLookup(capture.id);

    expect(pageUrls).toEqual([PAGE]);
    expect(await db.prisma.ingredient.count()).toBe(1);
    expect(await db.prisma.ingredientAlias.count()).toBe(0);
    expect(await db.prisma.evidence.count()).toBe(0);
  });

  it("does not follow a second citation redirect", async () => {
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    const hop = "https://example.test/hop";
    const finalUrl = "https://example.test/final";
    configureModel();
    const pageUrls: string[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/chat/completions")) {
        return chat(JSON.stringify({ ingredients: [proposal("Niacinamide", { regulatory: null })] }));
      }
      pageUrls.push(String(url));
      if (String(url) === PAGE) return new Response(null, { status: 301, headers: { Location: hop } });
      if (String(url) === hop) return new Response(null, { status: 301, headers: { Location: finalUrl } });
      return html(PAGE_HTML);
    });

    await runLookup(capture.id);

    expect(pageUrls).toEqual([PAGE, hop]);
    expect(pageUrls).not.toContain(finalUrl);
    expect(await db.prisma.ingredient.count()).toBe(1);
    expect(await db.prisma.ingredientAlias.count()).toBe(0);
    expect(await db.prisma.evidence.count()).toBe(0);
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
    expect(await db.prisma.ingredient.count()).toBe(1);
    expect(await db.prisma.ingredientAlias.count()).toBe(0);
    expect(await db.prisma.evidence.count()).toBe(0);
    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
  });

  it("leaves the token unknown when the display-name slug already has an alias", async () => {
    await db.prisma.ingredient.create({
      data: {
        id: "lookup-existing",
        slug: "niacinamide",
        displayName: "Existing",
        aliases: { create: { name: "Existing", nameType: "common", normalized: "existing" } },
      },
    });
    await db.prisma.preferenceFlag.create({
      data: { code: "lookup-gluten", label: "Gluten", categoryScope: "food" },
    });
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide", { flags: ["lookup-gluten"] })]);

    await runLookup(capture.id);

    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "unknown",
      ingredientId: null,
    });
    expect(await db.prisma.evidence.count({ where: { ingredientId: "lookup-existing" } })).toBe(0);
    expect(await db.prisma.ingredientAlias.count({ where: { ingredientId: "lookup-existing" } })).toBe(1);
    expect(await db.prisma.ingredientFlag.count({ where: { ingredientId: "lookup-existing" } })).toBe(0);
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

    const reply = async () => [proposal("Niacinamide")];
    await expect(domain.runEncyclopediaLookup(
      capture.id,
      OWNER,
      reply,
      reply,
      async () => {
        throw new Error("download failed");
      },
    )).rejects.toThrow("download failed");

    expect(await db.prisma.capture.findUniqueOrThrow({ where: { id: capture.id } })).toMatchObject({
      lookupStatus: "finished",
    });
    expect(await db.prisma.ingredient.count()).toBe(1);
    expect(await db.prisma.ingredientAlias.count()).toBe(0);
    expect(await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } })).toMatchObject({
      matchStatus: "matched",
    });
  });

  it("stores the ingredient and links only a catalog flag code", async () => {
    await db.prisma.preferenceFlag.create({
      data: { code: "lookup-gluten", label: "Gluten", categoryScope: null },
    });
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide", { flags: ["lookup-gluten", "lookup-gluten", "lookup-not-in-catalog"] })]);

    await runLookup(capture.id);

    const modelCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/chat/completions"));
    const modelBody = JSON.parse(modelCall?.[1].body);
    expect(modelBody.messages[0].content).toContain("Never invent a code");
    expect(modelBody.messages[0].content).not.toContain("lookup-gluten");
    expect(JSON.parse(modelBody.messages.at(-1).content)).toEqual({
      tokens: ["Niacinamide"],
      catalog: [{ code: "lookup-gluten", label: "Gluten" }],
    });

    const item = await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } });
    expect(item.matchStatus).toBe("matched");
    const links = await db.prisma.ingredientFlag.findMany({
      where: { ingredientId: item.ingredientId! },
      include: { flag: true },
    });
    expect(links).toEqual([
      expect.objectContaining({
        productCategory: null,
        flag: expect.objectContaining({ code: "lookup-gluten", categoryScope: null }),
      }),
    ]);
    expect(await db.prisma.preferenceFlag.findUnique({ where: { code: "lookup-not-in-catalog" } })).toBeNull();
    expect(await db.prisma.userPreference.count()).toBe(0);
  });

  it("writes the parent flag when the reply includes a child code", async () => {
    await db.prisma.preferenceFlag.createMany({
      data: [
        { code: "lookup-gluten", label: "Gluten", categoryScope: "food" },
        { code: "lookup-gluten:wheat", label: "Wheat", categoryScope: null },
      ],
    });
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide", { flags: ["lookup-gluten:wheat"] })]);

    await runLookup(capture.id);

    const modelCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/chat/completions"));
    expect(JSON.parse(JSON.parse(modelCall?.[1].body).messages.at(-1).content).catalog).toEqual([
      { code: "lookup-gluten", label: "Gluten" },
      { code: "lookup-gluten:wheat", label: "Wheat" },
    ]);

    const item = await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } });
    expect(item.matchStatus).toBe("matched");
    const links = await db.prisma.ingredientFlag.findMany({
      where: { ingredientId: item.ingredientId! },
      orderBy: { flag: { code: "asc" } },
      include: { flag: true },
    });
    expect(links.map((link) => ({
      code: link.flag.code,
      productCategory: link.productCategory,
    }))).toEqual([
      { code: "lookup-gluten", productCategory: "food" },
      { code: "lookup-gluten:wheat", productCategory: null },
    ]);
  });

  it("stores the ingredient when flags are omitted or empty", async () => {
    const omitted = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide")]);
    await runLookup(omitted.id);
    const omittedView = await domain.getCapture(OWNER, omitted.id);
    expect(omittedView.items[0]).toMatchObject({ matchStatus: "matched" });
    expect(omittedView.items[0]?.ingredient?.flags).toEqual([]);

    const empty = await createCapture({ items: [{ rawToken: "Panthenol", matchStatus: "unknown" }] });
    stubFetch(
      [proposal("Panthenol", { displayName: "Panthenol", flags: [] })],
      "<p>Panthenol is a moisturizer.</p>",
    );
    await runLookup(empty.id);
    const emptyView = await domain.getCapture(OWNER, empty.id);
    expect(emptyView.items[0]).toMatchObject({ rawToken: "Panthenol", matchStatus: "matched" });
    expect(emptyView.items[0]?.ingredient?.flags).toEqual([]);
  });

  it("returns enabledByUser true only for a flag this user has enabled", async () => {
    const parent = await db.prisma.preferenceFlag.create({
      data: { code: "lookup-gluten", label: "Gluten", categoryScope: "food" },
    });
    await db.prisma.preferenceFlag.create({
      data: { code: "lookup-gluten:wheat", label: "Wheat", categoryScope: "food" },
    });
    await db.prisma.userPreference.create({ data: { userId: OWNER, flagId: parent.id } });
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide", { flags: ["lookup-gluten:wheat"] })]);

    await runLookup(capture.id);

    const view = await domain.getCapture(OWNER, capture.id);
    expect(view.items[0]?.ingredient?.flags).toEqual([
      expect.objectContaining({ code: "lookup-gluten", label: "Gluten", enabledByUser: true }),
      expect.objectContaining({ code: "lookup-gluten:wheat", label: "Wheat", enabledByUser: false }),
    ]);
  });

  it("retries claims for a held preview and does not replace its flags", async () => {
    await db.prisma.preferenceFlag.create({
      data: { code: "lookup-gluten", label: "Gluten", categoryScope: "food" },
    });
    const capture = await createCapture({ items: [{ rawToken: "Niacinamide", matchStatus: "unknown" }] });
    stubFetch([proposal("Niacinamide", { flags: ["lookup-gluten"] })], "<p>Water is a solvent.</p>");
    await runLookup(capture.id);
    const preview = await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } });
    expect(preview.matchStatus).toBe("matched");

    fetchMock.mockReset();
    stubFetch([proposal("Niacinamide", { flags: ["lookup-not-a-flag"] })]);
    await runLookup(capture.id);

    const chatBodies = fetchMock.mock.calls
      .filter((call) => String(call[0]).endsWith("/chat/completions"))
      .map((call) => JSON.parse(JSON.parse(call[1].body).messages.at(-1).content));
    expect(chatBodies).toEqual([
      { tokens: [{ token: "Niacinamide", displayName: "Niacinamide" }] },
    ]);
    const item = await db.prisma.captureItem.findFirstOrThrow({ where: { captureId: capture.id } });
    expect(item).toMatchObject({ matchStatus: "matched", ingredientId: preview.ingredientId });
    const flags = await db.prisma.ingredientFlag.findMany({ where: { ingredientId: preview.ingredientId! } });
    expect(flags).toHaveLength(1);
    expect(await db.prisma.ingredientAlias.count({ where: { ingredientId: preview.ingredientId! } })).toBe(1);
  });
});

describe("lookup budget", () => {
  it("grows the abort and the reclaim window with the tokens sent, then stops", () => {
    expect(domain.abortMs(1)).toBe(45_000);
    expect(domain.reclaimMs(0)).toBe(15_000);
    expect(domain.reclaimMs(1)).toBe(220_000);
    expect(domain.abortMs(2)).toBe(50_000);
    expect(domain.reclaimMs(2)).toBe(240_000);
    expect(domain.abortMs(10)).toBe(90_000);
    expect(domain.reclaimMs(10)).toBe(400_000);
    expect(domain.reclaimMs(40)).toBe(domain.reclaimMs(10));
  });
});
