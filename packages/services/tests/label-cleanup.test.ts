// Label-cleanup seam contract: no model call when unconfigured; any failed
// call returns null so processing falls back to the tokenizer. fetch is
// stubbed; these tests never call a real model. See ADR-0014.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanLabelText } from "../src/label-cleanup";

const LABEL = "Brand X Lotion INGREDIENTS: Aqua, Shea Butt3r; Parfum.";
const ENV_KEYS = ["LLM_BASE_URL", "OPENAI_API_KEY", "LLM_MODEL"] as const;

function reply(content: string, status = 200) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });
}

describe("cleanLabelText", () => {
  const original = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const fetchMock = vi.fn();

  beforeEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const key of ENV_KEYS) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  it("returns null without calling the model when LLM_BASE_URL is unset", async () => {
    expect(await cleanLabelText(LABEL)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the model's list and sends the model name and bearer key", async () => {
    process.env.LLM_BASE_URL = "https://llm.example/v1";
    process.env.OPENAI_API_KEY = "test-key";
    process.env.LLM_MODEL = "generate";
    fetchMock.mockResolvedValue(reply("Aqua, Shea Butter, Parfum"));

    expect(await cleanLabelText(LABEL)).toBe("Aqua, Shea Butter, Parfum");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://llm.example/v1/chat/completions");
    expect(init.headers.Authorization).toBe("Bearer test-key");
    const body = JSON.parse(init.body);
    expect(body.model).toBe("generate");
    expect(body.messages[0].content).toContain(
      "Artificial food coloring (Red 40, Blue #1) becomes Artificial food coloring, Red 40, Blue #1",
    );
    expect(body.messages[0].content).toContain(
      "Dough conditioners (sodium stearoyl lactylate, DATEM, ascorbic acid)",
    );
    expect(body.messages[0].content).toContain("manufactured on shared equipment with milk");
    expect(body.messages[0].content).toContain("Contains 2% or less of: yeast, soybean oil");
    expect(body.messages[0].content).toContain("Drop a remaining name when it repeats an ingredient already listed");
    expect(body.messages[0].content).toContain("May contain peanuts");
    expect(body.messages.at(-1)).toEqual({ role: "user", content: LABEL });
  });

  it("drops a lead-in before the list, up to its colon", async () => {
    process.env.LLM_BASE_URL = "https://llm.example/v1";
    fetchMock.mockResolvedValue(reply("Here are the ingredients: Aqua, Shea Butter, Parfum"));

    expect(await cleanLabelText(LABEL)).toBe("Aqua, Shea Butter, Parfum");
  });

  it.each([
    // A list in the body proves the status check, not the blank check, rejects it.
    ["a 429 rate limit", () => reply("Aqua, Shea Butter, Parfum", 429)],
    ["a blank reply", () => reply("   ")],
  ])("returns null on %s", async (_case, response) => {
    process.env.LLM_BASE_URL = "https://llm.example/v1";
    fetchMock.mockResolvedValue(response());

    expect(await cleanLabelText(LABEL)).toBeNull();
  });

  it("returns null when the request throws (timeout or network error)", async () => {
    process.env.LLM_BASE_URL = "https://llm.example/v1";
    fetchMock.mockRejectedValue(new Error("network down"));

    expect(await cleanLabelText(LABEL)).toBeNull();
  });
});
