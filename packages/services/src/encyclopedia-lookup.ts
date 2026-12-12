// Encyclopedia lookup seam. Asks an OpenAI-compatible model for ingredient
// proposals, then downloads each citation page once. Contract:
// docs/specs/capture/encyclopedia-lookup.md.
import { log } from "@project/log";

const MODEL_TIMEOUT_MS = 20_000;
const MODEL_RETRY_WAIT_MS = 10_000;
const CITATION_TIMEOUT_MS = 10_000;
const CITATION_MAX_BYTES = 1_000_000;

const SYSTEM_PROMPT = `You describe ingredient-label tokens that are missing from an encyclopedia.
Reply with one JSON object and no other text, in this shape:
{"ingredients":[{"token":"","displayName":"","originSummary":"plant|synthetic|animal|mineral|mixed","manufacturerUse":"","profileSummary":"","evidence":{"claimType":"safety|function|controversy","summary":"","publisher":"","url":"","quote":""},"regulatory":null}]}
Rules:
- Include only tokens from the user message. Never add a token.
- originSummary is exactly one of plant, synthetic, animal, mineral, mixed.
- evidence.quote is a short verbatim passage from the page at evidence.url.
- regulatory is an object with jurisdiction, statusText, authority, url, and quote, or null when you have no jurisdiction status.
- jurisdiction is a short uppercase code such as US or EU.`;

function unwrapJson(content: string): string {
  const trimmed = content.trim().replace(/^\uFEFF/, "");
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return (fenced ? fenced[1]! : trimmed).trim();
}

// The reply object is the JSON in the chat message, not the HTTP envelope.
function ingredientsFromContent(content: string): unknown[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapJson(content));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const ingredients = (parsed as { ingredients?: unknown }).ingredients;
  return Array.isArray(ingredients) ? ingredients : null;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function postCompletion(baseUrl: string, body: string, apiKey: string | undefined): Promise<Response> {
  return fetchWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body,
    },
    MODEL_TIMEOUT_MS,
  );
}

export async function completeEncyclopediaLookup(tokens: string[]): Promise<unknown[] | null> {
  const baseUrl = process.env.LLM_BASE_URL?.trim();
  if (!baseUrl) return null;

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const body = JSON.stringify({
    model: process.env.LLM_MODEL?.trim() || "generate",
    temperature: 0,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: JSON.stringify({ tokens }) },
    ],
  });

  try {
    let response = await postCompletion(baseUrl, body, apiKey);
    if (response.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, MODEL_RETRY_WAIT_MS));
      response = await postCompletion(baseUrl, body, apiKey);
    }
    if (!response.ok) {
      log.warn({ status: response.status }, "encyclopedia lookup model call skipped");
      return null;
    }
    const json = await response.json();
    const content: unknown = json?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) return null;
    return ingredientsFromContent(content);
  } catch (error) {
    log.warn({ err: error }, "encyclopedia lookup model call failed");
    return null;
  }
}

async function readLimitedText(response: Response): Promise<string | null> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > CITATION_MAX_BYTES) return null;

  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    return new TextEncoder().encode(text).byteLength > CITATION_MAX_BYTES ? null : text;
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > CITATION_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

// One attempt. Redirects are not followed. A timeout, a dropped connection,
// or any non-200 returns null.
export async function downloadCitationPage(url: string): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(
      url,
      { method: "GET", redirect: "manual" },
      CITATION_TIMEOUT_MS,
    );
    if (!response.ok) return null;
    return await readLimitedText(response);
  } catch (error) {
    log.warn({ err: error }, "citation page download failed");
    return null;
  }
}
