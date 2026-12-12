"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { orderIngredientBreakdown } from "./ingredient-order";
import { IngredientSources, type IngredientEvidence } from "./ingredient-sources";
import { FavoriteButton } from "./favorites/favorite-button";

export interface CaptureSummary {
  id: string;
  source: string;
  status: string;
  lookupStatus: "idle" | "running" | "finished";
  blobName: string | null;
  rawText: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CaptureItemDetail {
  sortOrder: number;
  rawToken: string;
  ingredientId: string | null;
  matchStatus: "matched" | "unknown" | "ambiguous";
  ingredient: {
    id: string;
    slug: string;
    displayName: string;
    profile: {
      originSummary: string;
      manufacturerUse: string;
      summary: string;
    } | null;
    evidence: IngredientEvidence[];
    regulatoryStatuses: Array<{
      jurisdiction: string;
      statusText: string;
      authority: string;
      sourceUrl: string;
      asOfDate: string;
    }>;
    flags: Array<{
      id: string;
      code: string;
      label: string;
      categoryScope: string | null;
      productCategory: string | null;
      enabledByUser: boolean;
    }>;
  } | null;
}

export interface CaptureDetail extends CaptureSummary {
  items: CaptureItemDetail[];
}

interface AnalyzePanelProps {
  initialCaptureId?: string;
}

function getFileName(blobName: string | null, id: string): string {
  if (!blobName) return `capture-${id.slice(-6)}`;
  const parts = blobName.split("/");
  return parts[parts.length - 1] || blobName;
}

function formatDateTime(isoString: string) {
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return { date: "Unknown date", time: "Unknown time" };
  return {
    date: date.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }),
    time: date.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    }),
  };
}

function regulatorySource(sourceUrl: string): string | null {
  try {
    const url = new URL(sourceUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? sourceUrl : null;
  } catch {
    return null;
  }
}

export function AnalyzePanel({ initialCaptureId }: AnalyzePanelProps) {
  const [captures, setCaptures] = useState<CaptureSummary[]>([]);
  const [selectedCaptureId, setSelectedCaptureId] = useState<string | null>(
    initialCaptureId ?? null,
  );
  const [selectedCapture, setSelectedCapture] = useState<CaptureDetail | null>(null);
  const [loadingCaptures, setLoadingCaptures] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [requestingLookup, setRequestingLookup] = useState(false);
  const [lookupRetryAvailable, setLookupRetryAvailable] = useState(false);
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const selectedIdRef = useRef(selectedCaptureId);
  selectedIdRef.current = selectedCaptureId;
  const [ingredientText, setIngredientText] = useState("");
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);

  // 1. Fetch all user captures
  const fetchCaptures = useCallback(async () => {
    setLoadingCaptures(true);
    try {
      const res = await fetch("/api/captures", { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`Failed to load captures (${res.status})`);
      const data = (await res.json()) as CaptureSummary[];
      setCaptures(data);

      // Select initial or first available
      if (data.length > 0) {
        setSelectedCaptureId((prev) => {
          if (prev && data.some((c) => c.id === prev)) return prev;
          return data[0]?.id ?? null;
        });
      }
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : "Unable to load captures",
        type: "error",
      });
    } finally {
      setLoadingCaptures(false);
    }
  }, []);

  useEffect(() => {
    void fetchCaptures();
  }, [fetchCaptures]);

  // 2. Fetch details for the selected capture
  const fetchCaptureDetail = useCallback(async (id: string, options?: {
    signal?: AbortSignal;
    background?: boolean;
    onUnavailable?: () => void;
  }) => {
    const isCurrent = () => !options?.signal?.aborted && selectedIdRef.current === id;
    if (!options?.background) setLoadingDetail(true);
    try {
      const res = await fetch(`/api/captures/${encodeURIComponent(id)}`, {
        headers: { Accept: "application/json" },
        signal: options?.signal,
        cache: "no-store",
      });
      if (!isCurrent()) return null;
      if (res.status === 401 || res.status === 404) options?.onUnavailable?.();
      if (!res.ok) throw new Error(`Failed to load capture details (${res.status})`);
      const data = (await res.json()) as CaptureDetail;
      if (!isCurrent()) return null;
      setSelectedCapture(data);
      return data;
    } catch (err) {
      if (isCurrent()) setToast({
        message: err instanceof Error ? err.message : "Unable to load capture detail",
        type: "error",
      });
      return null;
    } finally {
      if (!options?.background && isCurrent()) setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setIngredientText("");
    setSelectedCapture(null);
    if (selectedCaptureId) {
      void fetchCaptureDetail(selectedCaptureId, { signal: controller.signal });
    }
    return () => controller.abort();
  }, [selectedCaptureId, fetchCaptureDetail]);

  const lookupCaptureId = selectedCapture?.id;
  const lookupStatus = selectedCapture?.lookupStatus;
  useEffect(() => {
    setLookupRetryAvailable(false);
    if (!lookupCaptureId || lookupCaptureId !== selectedCaptureId || lookupStatus !== "running") return;

    const controller = new AbortController();
    let stopped = false;
    let fetching = false;
    const reclaimTimer = setTimeout(() => setLookupRetryAvailable(true), 3 * 60 * 1000);
    const pollTimer = setInterval(() => {
      if (stopped || fetching) return;
      fetching = true;
      void fetchCaptureDetail(lookupCaptureId, {
        signal: controller.signal,
        background: true,
        onUnavailable: () => {
          stopped = true;
          clearInterval(pollTimer);
          clearTimeout(reclaimTimer);
          setSelectedCapture(null);
        },
      }).finally(() => { fetching = false; });
    }, 3000);
    return () => {
      controller.abort();
      clearInterval(pollTimer);
      clearTimeout(reclaimTimer);
    };
  }, [lookupCaptureId, lookupStatus, selectedCaptureId, lookupAttempt, fetchCaptureDetail]);

  const handleLookup = async () => {
    if (!selectedCaptureId || requestingLookup) return;
    const id = selectedCaptureId;
    setRequestingLookup(true);
    setToast(null);
    try {
      const res = await fetch(`/api/captures/${encodeURIComponent(id)}/lookup`, { method: "POST" });
      const body = await res.json() as { lookupStatus?: string; error?: { code?: string; message?: string } };
      if (selectedIdRef.current !== id) return;
      if (res.status === 202 || (res.status === 409 && body.error?.code === "LOOKUP_IN_PROGRESS")) {
        setSelectedCapture((capture) => capture?.id === id ? { ...capture, lookupStatus: "running" } : capture);
        setLookupAttempt((attempt) => attempt + 1);
      } else if (res.status === 200 && body.lookupStatus === "idle") {
        setSelectedCapture((capture) => capture?.id === id ? { ...capture, lookupStatus: "idle" } : capture);
      } else {
        throw new Error(body.error?.message ?? `Ingredient lookup failed (${res.status})`);
      }
    } catch (err) {
      if (selectedIdRef.current === id) setToast({
        message: err instanceof Error ? err.message : "Unable to look up ingredients",
        type: "error",
      });
    } finally {
      setRequestingLookup(false);
    }
  };

  // 3. Trigger Scanning and OCR processing
  const handleAnalyze = async () => {
    if (!selectedCaptureId || analyzing || !selectedCapture || selectedCapture.id !== selectedCaptureId) return;

    setAnalyzing(true);
    setToast(null);

    try {
      if (selectedCapture.status !== "uploaded") {
        if (!await fetchCaptureDetail(selectedCaptureId)) return;
        setToast({ message: "Displaying saved results. Upload a new photo to run a new analysis.", type: "success" });
        return;
      }
      const res = await fetch(`/api/captures/${encodeURIComponent(selectedCaptureId)}/process`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ingredientText.trim() ? { text: ingredientText.trim() } : {}),
      });

      if (!res.ok) {
        if (res.status === 409) {
          // Already processed; refresh detail
          if (!await fetchCaptureDetail(selectedCaptureId)) return;
          setToast({ message: "Photo was already analyzed. Displaying scanned text.", type: "success" });
          return;
        }
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `Scanning failed (${res.status})`);
      }

      if (!await fetchCaptureDetail(selectedCaptureId)) return;
      setToast({ message: "Photo scanned and analyzed successfully!", type: "success" });
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : "Failed to analyze photo.",
        type: "error",
      });
    } finally {
      setAnalyzing(false);
    }
  };

  if (loadingCaptures) {
    return (
      <div className="space-y-4">
        <div className="h-10 w-48 animate-pulse rounded-md bg-neutral-200" />
        <div className="h-96 animate-pulse rounded-xl border border-neutral-200 bg-neutral-100" />
      </div>
    );
  }

  if (captures.length === 0) {
    return (
      <div className="rounded-xl border border-forest bg-forest p-8 text-center space-y-4 shadow-sm">
        <h2 className="text-lg font-semibold text-white">No Pictures Available to Analyze</h2>
        <p className="text-sm text-white max-w-md mx-auto">
          You haven't captured any ingredient label photos yet. Go to the Capture tab to snap or
          upload your first picture.
        </p>
        <div>
          <a
            href="/capture"
            className="inline-flex cursor-pointer items-center rounded-md bg-white px-4 py-2 text-sm font-bold text-forest shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:scale-[1.02] hover:bg-ivory hover:shadow-md active:translate-y-0 active:scale-[0.98] active:shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transform-none"
          >
            Go to Capture Tab &rarr;
          </a>
        </div>
      </div>
    );
  }

  const fileName = selectedCapture
    ? getFileName(selectedCapture.blobName, selectedCapture.id)
    : "";
  const { date, time } = selectedCapture
    ? formatDateTime(selectedCapture.createdAt)
    : { date: "", time: "" };

  const isProcessed = selectedCapture?.status === "parsed";
  const rawText = selectedCapture?.rawText ?? "";

  // Check if any matched ingredient triggers enabled user preferences
  const flaggedItems =
    selectedCapture?.items.filter((item) =>
      item.ingredient?.flags.some((f) => f.enabledByUser),
    ) ?? [];

  return (
    <div className="space-y-8">
      {/* 1. Picture Selection Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-forest bg-forest p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <label htmlFor="capture-select" className="text-sm font-semibold text-white">
            Select Picture:
          </label>
          <select
            id="capture-select"
            value={selectedCaptureId ?? ""}
            onChange={(e) => setSelectedCaptureId(e.target.value)}
            className="rounded-md border border-white bg-white px-3 py-1.5 text-sm font-bold text-forest focus:border-lime focus:outline-none focus:ring-2 focus:ring-white"
          >
            {captures.map((c) => (
              <option key={c.id} value={c.id}>
                {getFileName(c.blobName, c.id)} ({formatDateTime(c.createdAt).date})
              </option>
            ))}
          </select>
        </div>

        {/* Analyze / Scan Button */}
        <div className="flex items-center gap-3">
          {selectedCaptureId && <FavoriteButton captureId={selectedCaptureId} label={fileName || "selected capture"} disabled={loadingDetail} />}
          <button
            type="button"
            disabled={analyzing || loadingDetail || !selectedCaptureId}
            onClick={() => void handleAnalyze()}
            className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-white bg-white px-4 py-2 text-sm font-bold text-forest shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:scale-[1.02] hover:bg-ivory hover:shadow-md active:translate-y-0 active:scale-[0.98] active:shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:pointer-events-none disabled:opacity-50 motion-reduce:transform-none"
          >
            {analyzing ? (
              <>
                <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-forest border-t-transparent" />
                Scanning & Processing...
              </>
            ) : selectedCapture && selectedCapture.status !== "uploaded" ? (
              "Refresh Results"
            ) : (
              "Analyze Photo"
            )}
          </button>
        </div>
      </div>

      {selectedCapture?.status === "uploaded" && (
        <details className="rounded-lg border border-neutral-200 bg-white p-4">
          <summary className="cursor-pointer font-semibold text-forest">Having trouble reading the photo? Paste the label text</summary>
          <label htmlFor="manual-ingredients" className="mt-3 block text-sm text-forest">Label text, including ingredients or nutrition facts</label>
          <textarea id="manual-ingredients" value={ingredientText} onChange={(event) => setIngredientText(event.target.value)}
            disabled={analyzing} maxLength={10000} rows={3} placeholder="Water, Glycerin, Citric Acid"
            className="mt-2 w-full rounded border border-neutral-300 bg-white p-3 text-sm text-forest" />
          <p className="mt-2 text-xs text-neutral-600">When supplied, this text is analyzed instead of reading the image. Leave it empty to use OCR, then choose Analyze Photo.</p>
        </details>
      )}
      {selectedCapture && selectedCapture.status !== "uploaded" && (
        <p className="text-sm text-neutral-600">This capture keeps its saved analysis. <a href="/capture" className="underline">Upload a new photo</a> to analyze it again with the updated parser.</p>
      )}

      {toast && (
        <div
          role="alert"
          aria-live="polite"
          className={`rounded-md border px-4 py-3 text-sm ${
            toast.type === "success"
              ? "border-green-300 bg-green-50 text-green-800"
              : "border-red-300 bg-red-50 text-red-800"
          }`}
        >
          {toast.message}
        </div>
      )}

      {/* 2. Photo Display & Scanned Text Section */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        {/* Left column of the right pane: The Selected Picture */}
        <section className="space-y-3 rounded-xl border border-forest bg-forest p-5 shadow-sm">
          <div className="flex items-center justify-between border-b border-white/25 pb-3">
            <div>
              <h2 className="text-base font-semibold text-white truncate" title={fileName}>
                {fileName}
              </h2>
              <p className="text-xs text-white">
                {date} at {time}
              </p>
            </div>
            <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-forest capitalize">
              {selectedCapture?.status ?? "uploaded"}
            </span>
          </div>

          <div className="relative flex min-h-[300px] max-h-[500px] w-full items-center justify-center overflow-hidden rounded-lg border border-white/25 bg-white">
            {selectedCapture?.blobName ? (
              <img
                src={`/api/captures/${selectedCapture.id}/image`}
                alt={fileName}
                className="max-h-[500px] w-full object-contain"
              />
            ) : (
              <div className="text-center p-8 text-forest">
                <p className="text-sm font-semibold">No image preview available</p>
              </div>
            )}
          </div>
        </section>

        {/* Right column of the right pane: The Extracted Text Box */}
        <section className="flex flex-col space-y-3 rounded-xl border border-forest bg-forest p-5 shadow-sm">
          <div className="border-b border-white/25 pb-3">
            <h2 className="text-base font-semibold text-white">Extracted Scanned Text</h2>
            <p className="text-xs text-white">
              Raw text recognized on the product ingredient label via OCR.
            </p>
          </div>

          {/* The separate text box for extracted text */}
          <div className="flex-1 flex flex-col space-y-2">
            <label htmlFor="scanned-text-box" className="sr-only">
              Scanned Label Text
            </label>
            <textarea
              id="scanned-text-box"
              readOnly
              rows={8}
              value={rawText}
              placeholder={
                isProcessed
                  ? "No text recognized on this label."
                  : "No text scanned yet. Click 'Analyze Photo' above to scan and extract text from this picture."
              }
              className="w-full flex-1 min-h-[220px] rounded-lg border border-white/40 bg-white p-3.5 font-mono text-sm text-forest placeholder-neutral-500 focus:outline-none focus:ring-2 focus:ring-white"
            />
          </div>

          {rawText && (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(rawText);
                  setToast({ message: "Text copied to clipboard!", type: "success" });
                }}
                className="inline-flex cursor-pointer items-center rounded-md border border-white bg-white px-3 py-1.5 text-xs font-bold text-forest shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:scale-[1.02] hover:bg-ivory hover:shadow-md active:translate-y-0 active:scale-[0.98] active:shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transform-none"
              >
                Copy Text
              </button>
            </div>
          )}
        </section>
      </div>

      {/* 3. Analyzed Ingredients & Preference Alerts */}
      {isProcessed && selectedCapture && (
        <section className="space-y-4 rounded-xl border border-forest bg-forest p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/25 pb-3">
            <div>
              <h2 className="text-lg font-semibold text-white">Ingredient Breakdown</h2>
              <p className="mt-3 text-sm text-white">
                Matched against your encyclopedia and dietary preferences.
              </p>
            </div>
            <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-forest">
              {selectedCapture.items.length} items parsed
            </span>
          </div>

          <div aria-live="polite">
            {selectedCapture.lookupStatus === "running" && !lookupRetryAvailable ? (
              <p role="status" className="text-sm text-white">Looking up ingredients…</p>
            ) : selectedCapture.items.some((item) => item.matchStatus === "unknown") && (
              <button
                type="button"
                disabled={requestingLookup}
                onClick={() => void handleLookup()}
                className="rounded-md bg-white px-4 py-2 text-sm font-bold text-forest shadow-sm hover:bg-ivory focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50"
              >
                Look up unknown ingredients
              </button>
            )}
          </div>
          {/* User Preference Alerts Banner */}
          {flaggedItems.length > 0 && (
            <div
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900 space-y-2"
            >
              <div className="flex items-center gap-2 font-semibold">
                <span aria-hidden="true">&#9888;</span>
                <span>Dietary Preference Alert:</span>
              </div>
              <ul className="list-disc pl-5 text-sm space-y-1">
                {flaggedItems.map((item) => {
                  const triggeredFlags = item.ingredient?.flags.filter((f) => f.enabledByUser) ?? [];
                  return (
                    <li key={item.sortOrder}>
                      <span className="font-medium">{item.rawToken}</span> triggers{" "}
                      <span className="font-semibold">
                        {triggeredFlags.map((f) => f.label).join(", ")}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Parsed Ingredients List */}
          <div className="overflow-x-auto rounded-lg border border-white/25 bg-white">
            <table className="min-w-full divide-y divide-neutral-200 text-sm">
              <thead className="bg-ivory text-left font-bold text-forest">
                <tr>
                  <th className="px-4 py-3">#</th>
                  <th className="px-4 py-3">Ingredient on Label</th>
                  <th className="px-4 py-3">Encyclopedia Match</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Flags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 bg-white">
                {orderIngredientBreakdown(selectedCapture.items).map((item) => {
                  const hasAlert = item.ingredient?.flags.some((f) => f.enabledByUser);
                  return (
                    <tr
                      key={item.sortOrder}
                      className={hasAlert ? "bg-amber-50/50" : "hover:bg-ivory"}
                    >
                      <td className="px-4 py-3 text-neutral-500 font-mono text-xs">
                        {item.sortOrder + 1}
                      </td>
                      <td className="px-4 py-3 font-semibold text-forest">
                        {item.rawToken}
                      </td>
                      <td className="min-w-64 max-w-xl px-4 py-3 text-forest">
                        {item.ingredient ? (
                          <div>
                            <span className="font-semibold">{item.ingredient.displayName}</span>
                            {item.ingredient.profile?.summary && (
                              <p className="text-xs text-neutral-500 mt-0.5">
                                {item.ingredient.profile.summary}
                              </p>
                            )}
                            <IngredientSources evidence={item.ingredient.evidence} />
                            {item.ingredient.regulatoryStatuses.map((status, index) => {
                              const source = regulatorySource(status.sourceUrl);
                              return (
                                <p key={index} className="mt-2 text-xs text-neutral-600">
                                  {status.jurisdiction}: {status.statusText}{" · "}
                                  {source ? (
                                    <a href={source} className="rounded-xs text-forest underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest">
                                      {status.authority}
                                    </a>
                                  ) : status.authority}
                                </p>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-neutral-400 italic">Not in encyclopedia</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                            item.matchStatus === "matched"
                              ? "bg-green-100 text-green-800"
                              : item.matchStatus === "ambiguous"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-neutral-100 text-neutral-600"
                          }`}
                        >
                          {item.matchStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {item.ingredient && item.ingredient.flags.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {item.ingredient.flags.map((f) => (
                              <span
                                key={f.id}
                                className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                                  f.enabledByUser
                                    ? "bg-red-100 text-red-800 border border-red-200"
                                    : "bg-neutral-100 text-neutral-700"
                                }`}
                              >
                                {f.label}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-neutral-400">&mdash;</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
