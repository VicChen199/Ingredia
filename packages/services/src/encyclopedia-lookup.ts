// Encyclopedia lookup seam. Asks an OpenAI-compatible model for ingredient
// proposals, then downloads each citation page once. Contract:
// docs/specs/capture/encyclopedia-lookup.md.
import { log } from "@project/log";

const MODEL_RETRY_WAIT_MS = 10_000;
const CITATION_TIMEOUT_MS = 10_000;
const CITATION_MAX_BYTES = 1_000_000;

const PROFILE_PROMPT = `You describe ingredient-label tokens that are missing from an encyclopedia.
Reply with one JSON object and no other text. Do not copy this example's token:
{"ingredients":[{"token":"niacinamide","displayName":"Niacinamide","originSummary":"synthetic","manufacturerUse":"skin conditioning","profileSummary":"A form of vitamin B3 used in leave-on skin products.","flags":[]}]}
Rules:
- Include only tokens from the user message. Copy each token exactly. Never add a token.
- originSummary is exactly one of plant, synthetic, animal, mineral, mixed.
- profileSummary is one sentence. manufacturerUse is a short phrase.
- Do not include citations, evidence, regulatory status, or URLs.
- The user message includes catalog. flags is an array of code strings copied from that catalog, or an empty array when none apply. Never invent a code. When a code contains a colon, also include the parent code (the part before the first colon) if that parent is in the catalog. An ingredient is still valid when flags is empty or omitted.`;

const CLAIMS_PROMPT = `You cite sources for ingredient-label tokens that already have a display name.
Reply with one JSON object and no other text. Do not copy this example's token or URLs:
{"ingredients":[{"token":"niacinamide","evidence":{"claimType":"function","summary":"Used as a cosmetic skin-conditioning agent.","publisher":"U.S. Food and Drug Administration","url":"https://example.test/niacinamide"},"regulatory":{"jurisdiction":"US","statusText":"Permitted as a cosmetic ingredient.","authority":"U.S. Food and Drug Administration","url":"https://example.test/niacinamide-status"}}]}
Rules:
- Include only tokens from the user message. Copy each token exactly. Never add a token.
- evidence.claimType is exactly one of safety, function, controversy.
- evidence.url and regulatory.url are http or https pages about that token. The lookup downloads each URL once, with no browser. Do not cite a page that shows a CAPTCHA, a browser check, or a login wall, because that download will not contain the ingredient. Do not write a passage from the page.
- regulatory is an object with jurisdiction, statusText, authority, and url, or null when you have no jurisdiction status.
- jurisdiction is a short uppercase code such as US or EU.
- Do not change the display name or the preference flags.`;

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

function trimmedEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

// A non-empty LOOKUP_ name overrides its shared pair. Label cleanup does not read these.
function lookupModelSettings(): { baseUrl: string; apiKey: string | undefined; model: string } | null {
  const baseUrl = trimmedEnv("LOOKUP_LLM_BASE_URL") ?? trimmedEnv("LLM_BASE_URL");
  if (!baseUrl) return null;
  return {
    baseUrl,
    apiKey: trimmedEnv("LOOKUP_OPENAI_API_KEY") ?? trimmedEnv("OPENAI_API_KEY"),
    model: trimmedEnv("LOOKUP_LLM_MODEL") ?? trimmedEnv("LLM_MODEL") ?? "generate",
  };
}

async function postCompletion(
  baseUrl: string,
  body: string,
  apiKey: string | undefined,
  timeoutMs: number,
): Promise<Response> {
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
    timeoutMs,
  );
}

async function completeChat(
  phase: "profile" | "claims",
  userMessage: unknown,
  systemPrompt: string,
  timeoutMs: number,
): Promise<unknown[] | null> {
  const settings = lookupModelSettings();
  if (!settings) {
    log.info({ phase }, "lookup: model skipped, no model URL is set");
    return null;
  }

  const { baseUrl, apiKey, model } = settings;
  const body = JSON.stringify({
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: JSON.stringify(userMessage) },
    ],
  });

  try {
    log.info({ phase, timeoutMs }, "lookup: waiting on model");
    let response = await postCompletion(baseUrl, body, apiKey, timeoutMs);
    if (response.status === 429) {
      log.warn({ phase, waitMs: MODEL_RETRY_WAIT_MS }, "lookup: model rate limited, waiting to retry");
      await new Promise((resolve) => setTimeout(resolve, MODEL_RETRY_WAIT_MS));
      log.info({ phase, timeoutMs }, "lookup: waiting on model retry");
      response = await postCompletion(baseUrl, body, apiKey, timeoutMs);
    }
    if (!response.ok) {
      log.warn({ phase, status: response.status }, "lookup: model call skipped");
      return null;
    }
    const json = await response.json();
    const content: unknown = json?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      log.warn({ phase }, "lookup: model reply was empty");
      return null;
    }
    const ingredients = ingredientsFromContent(content);
    if (!ingredients) {
      log.warn({ phase }, "lookup: model reply was not an ingredients list");
      return null;
    }
    log.info(
      { phase, modelReturned: ingredients.length },
      `lookup: ${phase} model returned ${ingredients.length} ${ingredients.length === 1 ? "proposal" : "proposals"}`,
    );
    return ingredients;
  } catch (error) {
    log.warn({ err: error, phase }, "lookup: model call failed");
    return null;
  }
}

export async function completeEncyclopediaProfile(
  tokens: string[],
  catalog: { code: string; label: string }[],
  timeoutMs: number,
): Promise<unknown[] | null> {
  return completeChat(
    "profile",
    { tokens, catalog: catalog.map(({ code, label }) => ({ code, label })) },
    PROFILE_PROMPT,
    timeoutMs,
  );
}

export async function completeEncyclopediaClaims(
  tokens: { token: string; displayName: string }[],
  timeoutMs: number,
): Promise<unknown[] | null> {
  return completeChat("claims", { tokens }, CLAIMS_PROMPT, timeoutMs);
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

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type CitationPageDownload = { text: string } | { redirectTo: string };

function redirectTarget(requestUrl: string, response: Response): string | null {
  if (!REDIRECT_STATUSES.has(response.status)) return null;
  const location = response.headers.get("location")?.trim();
  if (!location) return null;
  try {
    return new URL(location, requestUrl).href;
  } catch {
    return null;
  }
}

// One attempt. A 301, 302, 303, 307, or 308 returns the Location URL and does
// not fetch it. Any other non-200, a timeout, or a dropped connection returns null.
export async function downloadCitationPage(url: string): Promise<CitationPageDownload | null> {
  log.info({ url, timeoutMs: CITATION_TIMEOUT_MS }, "lookup: waiting on citation page");
  try {
    const response = await fetchWithTimeout(
      url,
      { method: "GET", redirect: "manual" },
      CITATION_TIMEOUT_MS,
    );
    const redirectTo = redirectTarget(url, response);
    if (redirectTo) {
      await response.body?.cancel().catch(() => undefined);
      log.info({ url, status: response.status, redirectTo }, "lookup: citation page redirected");
      return { redirectTo };
    }
    if (!response.ok) {
      log.info({ url, status: response.status }, "lookup: citation page not usable");
      return null;
    }
    const text = await readLimitedText(response);
    if (text === null) {
      log.info({ url }, "lookup: citation page too large");
      return null;
    }
    log.info({ url, chars: text.length }, "lookup: citation page opened");
    return { text };
  } catch (error) {
    log.warn({ err: error, url }, "lookup: citation page download failed");
    return null;
  }
}
