import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureStatus } from "@project/db";

const OWNER_ID = "process-owner";
const OTHER_USER_ID = "process-other";
let signedInUserId: string | null = OWNER_ID;

process.env.PGLITE_DATA_DIR = "memory://";
delete process.env.DATABASE_URL;

const LABEL_BLOB = "capture/label.png";
const LABEL_IMAGE = { data: new Uint8Array([1, 2, 3]), contentType: "image/png" };
const OCR_LABEL = "Acme Shampoo\nIngredients: Coconut\nOil, Wheat, Parfum.";

// The blob store and OCR engine are faked; their adapters are covered in packages/services.
const services = vi.hoisted(() => ({
  downloadAttachment: vi.fn(),
  readLabelText: vi.fn(),
  cleanLabelText: vi.fn(),
}));
vi.mock("../../packages/services/src/index", () => services);

vi.mock("../../packages/auth/src/index", () => ({
  currentUserId: async () => {
    if (!signedInUserId) throw new Error("no identity");
    return signedInUserId;
  },
}));

const [{ POST }, db, domain] = await Promise.all([
  import("../../apps/web/app/api/captures/[id]/process/route"),
  import("@project/db"),
  import("@project/domain"),
]);

type ProcessBody = {
  capture: { id: string; status: string };
  items: { sortOrder: number; rawToken: string; ingredientId: string | null; matchStatus: string }[];
};

async function createCapture(
  userId = OWNER_ID,
  status: CaptureStatus = db.CaptureStatus.uploaded,
  blobName: string | null = LABEL_BLOB,
) {
  const capture = await db.prisma.capture.create({
    data: { userId, source: db.CaptureSource.camera, status, blobName },
  });
  return capture.id;
}

function processRequest(captureId: string, body?: unknown) {
  return POST(
    new Request(`http://localhost/api/captures/${captureId}/process`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: captureId }) },
  );
}

describe("POST /api/captures/:id/process", () => {
  beforeAll(async () => {
    await db.prisma.user.createMany({ data: [{ id: OWNER_ID }, { id: OTHER_USER_ID }] });
    await db.prisma.ingredient.createMany({
      data: [
        { id: "ing-wheat", slug: "wheat", displayName: "Wheat" },
        { id: "ing-fragrance", slug: "fragrance", displayName: "Fragrance" },
        { id: "ing-coconut-oil", slug: "coconut-oil", displayName: "Coconut oil" },
        { id: "ing-mint-a", slug: "mint-a", displayName: "Mint A" },
        { id: "ing-mint-b", slug: "mint-b", displayName: "Mint B" },
      ],
    });
    await db.prisma.ingredientAlias.createMany({
      data: [
        { ingredientId: "ing-wheat", name: "Wheat", nameType: "common", normalized: "wheat" },
        { ingredientId: "ing-fragrance", name: "Parfum", nameType: "inci", normalized: "parfum" },
        { ingredientId: "ing-coconut-oil", name: "Coconut oil", nameType: "common", normalized: "coconut oil" },
        { ingredientId: "ing-mint-a", name: "Mint", nameType: "common", normalized: "mint" },
        { ingredientId: "ing-mint-b", name: "Mint", nameType: "common", normalized: "mint" },
      ],
    });
  });

  beforeEach(() => {
    services.downloadAttachment.mockReset();
    services.downloadAttachment.mockImplementation(async (blobName: string) =>
      blobName === LABEL_BLOB ? LABEL_IMAGE : null,
    );
    services.readLabelText.mockReset();
    services.readLabelText.mockResolvedValue(OCR_LABEL);
    services.cleanLabelText.mockReset();
    services.cleanLabelText.mockResolvedValue(null);

  });

  afterAll(async () => {
    await db.prisma.user.deleteMany({ where: { id: { in: [OWNER_ID, OTHER_USER_ID] } } });
    await db.prisma.$disconnect();
  });

  it("parses text into ordered, matched CaptureItems and marks the capture parsed", async () => {
    const captureId = await createCapture();

    const response = await processRequest(captureId, { text: "Water, Wheat, Parfum" });

    expect(response.status).toBe(200);
    const body = (await response.json()) as ProcessBody;
    expect(body.capture).toEqual({ id: captureId, status: "parsed" });
    expect(body.items.map((item) => [item.rawToken, item.matchStatus, item.ingredientId])).toEqual([
      ["Water", "unknown", null],
      ["Wheat", "matched", "ing-wheat"],
      ["Parfum", "matched", "ing-fragrance"],
    ]);

    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.status).toBe("parsed");
    expect(capture?.rawText).toBe("Water, Wheat, Parfum");
    const items = await db.prisma.captureItem.findMany({
      where: { captureId },
      orderBy: { sortOrder: "asc" },
    });
    expect(items.map((item) => [item.sortOrder, item.rawToken, item.matchStatus])).toEqual([
      [0, "Water", "unknown"],
      [1, "Wheat", "matched"],
      [2, "Parfum", "matched"],
    ]);
    expect(services.downloadAttachment).not.toHaveBeenCalled();
    expect(services.readLabelText).not.toHaveBeenCalled();
  });
    it("uses the cleaned ingredient list when the label cleaner returns one", async () => {
    const messy = "Acme Lotion INGREDIENTS Whe4t Coconut 0il Parfum. May contain nuts";
    services.cleanLabelText.mockResolvedValue("Wheat, Coconut Oil, Parfum");
    const captureId = await createCapture();

    const response = await processRequest(captureId, { text: messy });

    expect(response.status).toBe(200);
    expect(services.cleanLabelText).toHaveBeenCalledWith(messy);
    const body = (await response.json()) as ProcessBody;
    expect(body.items.map((item) => [item.rawToken, item.matchStatus, item.ingredientId])).toEqual([
      ["Wheat", "matched", "ing-wheat"],
      ["Coconut Oil", "matched", "ing-coconut-oil"],
      ["Parfum", "matched", "ing-fragrance"],
    ]);

    // raw_text keeps what was actually on the label, not the cleaned list.
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.rawText).toBe(messy);
  });

  it.each([
    ["throws", () => services.cleanLabelText.mockRejectedValue(new Error("model down"))],
    ["returns a blank reply", () => services.cleanLabelText.mockResolvedValue("   ")],
  ])("falls back to the tokenizer when the label cleaner %s", async (_case, arrange) => {
    arrange();
    const captureId = await createCapture();

    const response = await processRequest(captureId, { text: "Water, Wheat, Parfum" });

    expect(response.status).toBe(200);
    expect(services.cleanLabelText).toHaveBeenCalledOnce();
    const body = (await response.json()) as ProcessBody;
    expect(body.items.map((item) => [item.rawToken, item.matchStatus, item.ingredientId])).toEqual([
      ["Water", "unknown", null],
      ["Wheat", "matched", "ing-wheat"],
      ["Parfum", "matched", "ing-fragrance"],
    ]);
  });

  it("reads the label image with OCR when no text is sent", async () => {
    const captureId = await createCapture();

    const response = await processRequest(captureId);

    expect(response.status).toBe(200);
    expect(services.downloadAttachment).toHaveBeenCalledWith(LABEL_BLOB);
    expect(services.readLabelText).toHaveBeenCalledWith(LABEL_IMAGE.data, LABEL_IMAGE.contentType);
    const body = (await response.json()) as ProcessBody;
    expect(body.items.map((item) => [item.rawToken, item.matchStatus, item.ingredientId])).toEqual([
      ["Acme Shampoo", "unknown", null],
      ["Coconut Oil", "matched", "ing-coconut-oil"],
      ["Wheat", "matched", "ing-wheat"],
      ["Parfum", "matched", "ing-fragrance"],
    ]);
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.status).toBe("parsed");
    expect(capture?.rawText).toBe("Acme Shampoo Ingredients: Coconut Oil, Wheat, Parfum.");
  });

  it("processes mixed nutrition OCR without a heading and keeps all label sections", async () => {
    const captureId = await createCapture();
    services.readLabelText.mockResolvedValueOnce("Nutrition Fool Serving size 1 can Calories 150 Total Carbohydrate 41g [V. & Bully HORN TYRLP, CARAMEL DOLOR, BUGAR. ACH, NATURAL FLAVOR, BOTTLED UNDER THE AUTHORITY OF EXAMPLE, NY.");
    const response = await processRequest(captureId);
    expect(response.status).toBe(200);
    const body = await response.json() as ProcessBody;
    expect(body.items).toHaveLength(6);
    expect(body.items[0].rawToken).toContain("Nutrition Fool Serving size");
    expect(body.items.map((item) => item.rawToken)).toContain("CARAMEL DOLOR");
    expect(body.items.map((item) => item.rawToken)).toContain("BOTTLED UNDER THE AUTHORITY OF EXAMPLE");
    expect(body.items.every((item) => item.matchStatus === "unknown")).toBe(true);
    expect(await db.prisma.capture.findUnique({ where: { id: captureId } }))
      .toMatchObject({ status: "parsed", rawText: expect.stringContaining("Nutrition Fool") });
    expect(await db.prisma.captureItem.count({ where: { captureId } })).toBe(6);
  });

  it("stores the eight ingredients along with nutrition and bottler text", async () => {
    const captureId = await createCapture();
    services.readLabelText.mockResolvedValueOnce("Nutrition Facts Serving size 1 can Calories 150 [noise. INGREDIENTS CARBONATED WATER, HIGH FRUCTOSE CORN SYRUP, CARAMEL COLOR, SUGAR, PHOSPHORIC ACID, CAFFEINE, CITRIC ACID, NATURAL FLAVOR. BOTTLED UNDER THE AUTHORITY OF PEPSICO, INC., PURCHASE, NY. CAFFEINE CONTENT: 38mg/12 fl oz.");
    const response = await processRequest(captureId);
    expect(response.status).toBe(200);
    const body = await response.json() as ProcessBody;
    expect(body.items.map((item) => item.rawToken)).toEqual([
      "Nutrition Facts Serving size 1 can Calories 150 [noise",
      "CARBONATED WATER", "HIGH FRUCTOSE CORN SYRUP", "CARAMEL COLOR", "SUGAR",
      "PHOSPHORIC ACID", "CAFFEINE", "CITRIC ACID", "NATURAL FLAVOR",
      "BOTTLED UNDER THE AUTHORITY OF PEPSICO", "INC", "PURCHASE", "NY", "CAFFEINE CONTENT: 38mg/12 fl oz",
    ]);
    expect(await db.prisma.captureItem.count({ where: { captureId } })).toBe(14);
    expect(await db.prisma.capture.findUnique({ where: { id: captureId } }))
      .toMatchObject({ status: "parsed", rawText: expect.stringContaining("Nutrition Facts") });
  });

  it("recovers unmatched brackets without losing matching or item ordering", async () => {
    const captureId = await createCapture();
    services.readLabelText.mockResolvedValueOnce("Ingredients: [Water, Wheat, Parfum.");
    const response = await processRequest(captureId);
    expect(response.status).toBe(200);
    const body = await response.json() as ProcessBody;
    expect(body.items.map((item) => [item.sortOrder, item.rawToken, item.matchStatus]))
      .toEqual([[0, "[Water", "unknown"], [1, "Wheat", "matched"], [2, "Parfum", "matched"]]);
  });

  it.each([
    ["the capture has no image", () => createCapture(OWNER_ID, db.CaptureStatus.uploaded, null)],
    ["the blob is missing", () => createCapture(OWNER_ID, db.CaptureStatus.uploaded, "capture/gone.png")],
    [
      "OCR fails",
      () => {
        services.readLabelText.mockRejectedValueOnce(new Error("engine timed out"));
        return createCapture();
      },
    ],
  ])("returns 502 and leaves the capture uploaded when %s", async (_label, setup) => {
    const captureId = await setup();

    const response = await processRequest(captureId);

    expect(response.status).toBe(502);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("TEXT_EXTRACTION_FAILED");
    expect(body.error.message).not.toContain("engine timed out");
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.status).toBe("uploaded");
    expect(capture?.rawText).toBeNull();
    expect(await db.prisma.captureItem.count({ where: { captureId } })).toBe(0);
  });

  it.each([[""], ["Ingredients: , ."]])(
    "returns 422 and leaves the capture uploaded when OCR text %j has no ingredients",
    async (ocrText) => {
      services.readLabelText.mockResolvedValueOnce(ocrText);
      const captureId = await createCapture();

      const response = await processRequest(captureId);

      expect(response.status).toBe(422);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        "NO_INGREDIENTS_FOUND",
      );
      const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
      expect(capture?.status).toBe("uploaded");
      expect(capture?.rawText).toBeNull();
    },
  );

  it("processes on retry after a failed OCR read", async () => {
    services.readLabelText.mockRejectedValueOnce(new Error("engine down"));
    const captureId = await createCapture();

    expect((await processRequest(captureId)).status).toBe(502);
    expect((await processRequest(captureId)).status).toBe(200);
  });

  it("retains text before an Ingredients: heading as unmatched label entries", async () => {
    const captureId = await createCapture();

    const response = await processRequest(captureId, { text: "Acme Bread, Organic. Ingredients: Wheat" });

    const body = (await response.json()) as ProcessBody;
    expect(body.items.map((item) => item.rawToken)).toEqual(["Acme Bread", "Organic", "Wheat"]);
  });

  it("normalizes case, accents, and the Ingredients: label before matching", async () => {
    const captureId = await createCapture();

    const response = await processRequest(captureId, { text: "Ingredients: COCONUT OIL; Crème." });

    const body = (await response.json()) as ProcessBody;
    expect(body.items.map((item) => [item.rawToken, item.matchStatus])).toEqual([
      ["COCONUT OIL", "matched"],
      ["Crème", "unknown"],
    ]);
  });

  it("marks a token shared by two ingredients as ambiguous with no ingredient", async () => {
    const captureId = await createCapture();

    const response = await processRequest(captureId, { text: "Mint" });

    const body = (await response.json()) as ProcessBody;
    expect(body.items).toEqual([
      { sortOrder: 0, rawToken: "Mint", ingredientId: null, matchStatus: "ambiguous" },
    ]);
  });

  it("splits a parenthetical ingredient group into its own tokens", async () => {
    const captureId = await createCapture();

    const response = await processRequest(captureId, { text: "Fragrance (Parfum, Limonene), Wheat" });

    const body = (await response.json()) as ProcessBody;
    expect(body.items.map((item) => item.rawToken)).toEqual(["Fragrance", "Parfum", "Limonene", "Wheat"]);
  });

  it.each([
    ["a non-string text", { text: 42 }],
    ["blank text", { text: "   " }],
    ["text with no ingredients", { text: ", ; ." }],
    ["text over 10,000 characters", { text: "a".repeat(10_001) }],
  ])("rejects %s with 400 and leaves the capture unchanged", async (_label, body) => {
    const captureId = await createCapture();

    const response = await processRequest(captureId, body);

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      "INVALID_PROCESS_REQUEST",
    );
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.status).toBe("uploaded");
    expect(capture?.rawText).toBeNull();
  });

  it.each([db.CaptureStatus.parsed, db.CaptureStatus.extracted, db.CaptureStatus.failed])(
    "returns 409 for a %s capture and changes nothing",
    async (status) => {
      const captureId = await createCapture(OWNER_ID, status);

      const response = await processRequest(captureId, { text: "Wheat" });

      expect(response.status).toBe(409);
      const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
      expect(capture?.status).toBe(status);
      expect(await db.prisma.captureItem.count({ where: { captureId } })).toBe(0);
    },
  );

  it("returns 404 for another user's capture without touching it", async () => {
    const captureId = await createCapture(OTHER_USER_ID);

    const response = await processRequest(captureId, { text: "Wheat" });

    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      "CAPTURE_NOT_FOUND",
    );
    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.status).toBe("uploaded");
  });

  it("does not read the image of a foreign or already-processed capture", async () => {
    const foreignId = await createCapture(OTHER_USER_ID);
    const parsedId = await createCapture(OWNER_ID, db.CaptureStatus.parsed);

    expect((await processRequest(foreignId)).status).toBe(404);
    expect((await processRequest(parsedId)).status).toBe(409);
    expect(services.downloadAttachment).not.toHaveBeenCalled();
    expect(services.readLabelText).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown capture id", async () => {
    const response = await processRequest("does-not-exist", { text: "Wheat" });

    expect(response.status).toBe(404);
  });

  it("returns 401 when there is no identity", async () => {
    const captureId = await createCapture();
    signedInUserId = null;
    try {
      const response = await processRequest(captureId, { text: "Wheat" });
      expect(response.status).toBe(401);
    } finally {
      signedInUserId = OWNER_ID;
    }
  });

  it("marks the capture failed with no items when the item write fails", async () => {
    const captureId = await createCapture();
    const transaction = vi
      .spyOn(db.prisma, "$transaction")
      .mockRejectedValueOnce(new Error("database went away"));

    try {
      const response = await processRequest(captureId, { text: "Wheat, Parfum" });

      expect(response.status).toBe(500);
      const body = (await response.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("CAPTURE_PROCESS_FAILED");
      expect(body.error.message).not.toContain("database went away");
    } finally {
      transaction.mockRestore();
    }

    const capture = await db.prisma.capture.findUnique({ where: { id: captureId } });
    expect(capture?.status).toBe("failed");
    expect(await db.prisma.captureItem.count({ where: { captureId } })).toBe(0);
  });
});
