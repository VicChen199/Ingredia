// The label-cleanup seam. Asks an OpenAI-compatible model to turn messy label
// text into one comma-separated line of ingredient names. Contract:
// docs/specs/capture/process.md, ADR-0014.
import { log } from "@project/log";

export const LLM_TIMEOUT_MS = 20_000;

const SYSTEM_PROMPT = `You clean up OCR text from product ingredient labels.
Rules:
1. Return only the ingredient names, in label order, separated by commas.
2. Fix OCR misreads where a digit or symbol replaced a letter: 0 -> o, 1 -> l or i, 3 -> e, 5 -> s, 8 -> b. Only fix it when the result is a real ingredient word.
3. Keep multi-word ingredient names together (Shea Butter, Coconut Oil, Sodium Laureth Sulfate).
4. Split ingredients grouped in parentheses or brackets into separate names. The group name and each name inside are their own comma-separated ingredients, with the parentheses and brackets removed. Do this for every group, including functional groups such as dough conditioners, colors, and flavors. Dough conditioners (sodium stearoyl lactylate, DATEM, ascorbic acid) becomes Dough conditioners, sodium stearoyl lactylate, DATEM, ascorbic acid. Artificial food coloring (Red 40, Blue #1) becomes Artificial food coloring, Red 40, Blue #1. Fragrance (Parfum, Limonene) becomes Fragrance, Parfum, Limonene. A color such as Red 40, Yellow 5, or Blue 1 is never left inside the coloring name.
5. Drop anything that is not an ingredient: brand names, warnings, directions, net weight, and notes. Remove notes surrounding an ingredient, including "manufactured on ...", "processed on ...", "produced on ...", and "made on ...". "salt (manufactured on shared equipment with milk)" becomes salt. A note with no ingredient left, such as "Manufactured on equipment that also processes soy", is dropped entirely.
6. Whenever a phrase uses "contains" or "contain", delete that wording, including "contains less than ...", "contains 2% or less of ...", "Contains:", and "may contain ...". Then decide what remains. Keep a remaining name only when it is a real ingredient that is not already in the list: "Contains 2% or less of: yeast, soybean oil" becomes yeast, soybean oil when those names are new. Drop a remaining name when it repeats an ingredient already listed: after wheat flour, "Contains: wheat flour, milk" keeps only milk. Drop what remains when it is not an ingredient in context, including a bioengineered statement ("Contains a bioengineered food ingredient") and a may-contain precaution ("May contain peanuts").
7. Never add an ingredient that is not on the label.
Reply with the list only, no other words.`;

const EXAMPLE_LABEL =
  "Acme Soap Ingredients: Water Glycer1n, Coconut 0il; Vitamin B12. Made in USA.";
const EXAMPLE_ANSWER = "Water, Glycerin, Coconut Oil, Vitamin B12";
const GROUP_LABEL =
  "INGREDIENTS: Wheat flour, dough conditioners (sodium stearoyl lactylate, DATEM, ascorbic acid), salt (manufactured on shared equipment with milk). Contains 2% or less of: yeast, soybean oil. Contains: wheat flour, milk. May contain peanuts. Contains a bioengineered food ingredient. Manufactured on equipment that also processes soy.";
const GROUP_ANSWER =
  "Wheat flour, dough conditioners, sodium stearoyl lactylate, DATEM, ascorbic acid, salt, yeast, soybean oil, milk";

export async function cleanLabelText(text: string): Promise<string | null> {
  const baseUrl = process.env.LLM_BASE_URL?.trim();
  if (!baseUrl) return null; // not configured: the tokenizer handles the text

  try {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: process.env.LLM_MODEL?.trim() || "generate",
        temperature: 0,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: EXAMPLE_LABEL },
          { role: "assistant", content: EXAMPLE_ANSWER },
          { role: "user", content: GROUP_LABEL },
          { role: "assistant", content: GROUP_ANSWER },
          { role: "user", content: text },
        ],
      }),
      signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
    });
    if (!response.ok) {
      log.warn({ status: response.status }, "label cleanup skipped");
      return null;
    }
    const json = await response.json();
    const content: string | undefined = json?.choices?.[0]?.message?.content;
    if (!content?.trim()) return null;
    // Drop a lead-in the model sometimes adds ("Here are the ingredients: …").
    const listOnly = content.includes(":") ? content.slice(content.lastIndexOf(":") + 1) : content;
    return listOnly.trim() || null;
  } catch (error) {
    log.warn({ err: error }, "label cleanup failed");
    return null; // timeout or network error: never fail the request
  }
}