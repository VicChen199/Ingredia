"use client";

import { useCallback, useEffect, useState } from "react";
import { orderIngredientBreakdown } from "./ingredient-order";
import {
  IngredientSources,
  IngredientRegulatoryStatuses,
  type IngredientEvidence,
  type IngredientRegulatoryStatus,
} from "./ingredient-sources";
import { FavoriteButton } from "./favorites/favorite-button";

const LOOKUP_RECLAIM_CAP_MS = 400_000;
const LOOKUP_POLL_MS = 2_000;
const LOOKUP_POLL_FAILURES = 3;

function lookupDeadlineMs(capture: {
  lookupDeadlineAt?: string | null;
  lookupStartedAt: string | null;
}): number | null {
  if (capture.lookupDeadlineAt) {
    const deadline = Date.parse(capture.lookupDeadlineAt);
    if (!Number.isNaN(deadline)) return deadline;
  }
  if (capture.lookupStartedAt) {
    const started = Date.parse(capture.lookupStartedAt);
    if (!Number.isNaN(started)) return started + LOOKUP_RECLAIM_CAP_MS;
  }
  return null;
}

function lookupWithinWindow(
  capture: { lookupStatus: string; lookupStartedAt: string | null; lookupDeadlineAt?: string | null },
  now: number,
): boolean {
  if (capture.lookupStatus !== "running") return false;
  const deadline = lookupDeadlineMs(capture);
  if (deadline === null) return true;
  return now < deadline;
}

function withoutId(current: Set<string>, id: string): Set<string> {
  if (!current.has(id)) return current;
  const next = new Set(current);
  next.delete(id);
  return next;
}

function withId(current: Set<string>, id: string): Set<string> {
  if (current.has(id)) return current;
  const next = new Set(current);
  next.add(id);
  return next;
}

export interface CaptureSummary {
  id: string;
  source: string;
  status: string;
  lookupStatus: "idle" | "running" | "finished";
  lookupStartedAt: string | null;
  lookupDeadlineAt: string | null;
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
    regulatoryStatuses: IngredientRegulatoryStatus[];
    hasAlias: boolean;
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

function itemNeedsLookup(item: CaptureItemDetail): boolean {
  if (item.matchStatus === "unknown") return true;
  return item.matchStatus === "matched"
    && item.ingredient !== null
    && !item.ingredient.hasAlias
    && item.ingredient.evidence.length === 0;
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

export function AnalyzePanel({ initialCaptureId }: AnalyzePanelProps) {
  const [captures, setCaptures] = useState<CaptureSummary[]>([]);
  const [selectedCaptureId, setSelectedCaptureId] = useState<string | null>(
    initialCaptureId ?? null,
  );
  const [selectedCapture, setSelectedCapture] = useState<CaptureDetail | null>(null);
  const [loadingCaptures, setLoadingCaptures] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [pendingLookups, setPendingLookups] = useState<Set<string>>(() => new Set());
  const [pollingIds, setPollingIds] = useState<Set<string>>(() => new Set());
  const [pollGaveUp, setPollGaveUp] = useState<Set<string>>(() => new Set());
  const [lookupNow, setLookupNow] = useState(Date.now);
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
  const fetchCaptureDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/captures/${encodeURIComponent(id)}`, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error(`Failed to load capture details (${res.status})`);
      const data = (await res.json()) as CaptureDetail;
      setSelectedCapture(data);
      return true;
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : "Unable to load capture detail",
        type: "error",
      });
      return false;
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    setIngredientText("");
    if (selectedCaptureId) {
      void fetchCaptureDetail(selectedCaptureId);
    } else {
      setSelectedCapture(null);
    }
  }, [selectedCaptureId, fetchCaptureDetail]);

  // Restore the lookup button when the claim window ends, and stop polling then.
  useEffect(() => {
    const now = Date.now();
    setLookupNow(now);
    if (selectedCapture?.lookupStatus !== "running") return;
    const deadline = lookupDeadlineMs(selectedCapture);
    if (deadline === null) return;
    const remaining = deadline - now;
    const captureId = selectedCapture.id;
    if (remaining <= 0) {
      setPollingIds((current) => withoutId(current, captureId));
      return;
    }
    const timer = window.setTimeout(() => {
      setLookupNow(Date.now());
      setPollingIds((current) => withoutId(current, captureId));
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [selectedCapture?.id, selectedCapture?.lookupStatus, selectedCapture?.lookupStartedAt, selectedCapture?.lookupDeadlineAt]);

  const selectedStatus = selectedCapture?.lookupStatus;
  const selectedStartedAt = selectedCapture?.lookupStartedAt ?? null;
  const selectedDeadlineAt = selectedCapture?.lookupDeadlineAt ?? null;
  const selectedDetailId = selectedCapture?.id;

  useEffect(() => {
    const id = selectedCaptureId;
    if (!id || selectedDetailId !== id) return;
    if (selectedStatus === "finished") {
      if (pollingIds.has(id)) setPollingIds((current) => withoutId(current, id));
      if (pollGaveUp.has(id)) setPollGaveUp((current) => withoutId(current, id));
      return;
    }
    if (pollGaveUp.has(id) && !pollingIds.has(id)) return;
    const withinWindow = selectedStatus === "running" && lookupWithinWindow(
      { lookupStatus: selectedStatus, lookupStartedAt: selectedStartedAt, lookupDeadlineAt: selectedDeadlineAt },
      lookupNow,
    );
    if (!withinWindow && !pollingIds.has(id)) return;

    let cancelled = false;
    let failures = 0;
    const timer = window.setInterval(() => {
      void (async () => {
        if (cancelled) return;
        try {
          const res = await fetch(`/api/captures/${encodeURIComponent(id)}`, {
            headers: { Accept: "application/json" },
            cache: "no-store",
          });
          if (!res.ok) throw new Error(`Failed to refresh lookup (${res.status})`);
          const data = (await res.json()) as CaptureDetail;
          if (cancelled || data.id !== id) return;
          failures = 0;
          setSelectedCapture((current) => current?.id === id ? data : current);
          if (data.lookupStatus === "finished") {
            setPollingIds((current) => withoutId(current, id));
            setPollGaveUp((current) => withoutId(current, id));
          }
        } catch {
          if (cancelled) return;
          failures += 1;
          if (failures < LOOKUP_POLL_FAILURES) return;
          cancelled = true;
          setPollingIds((current) => withoutId(current, id));
          setPollGaveUp((current) => withId(current, id));
          setToast({ message: "Could not refresh the lookup.", type: "error" });
        }
      })();
    }, LOOKUP_POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    selectedCaptureId,
    selectedDetailId,
    selectedStatus,
    selectedStartedAt,
    selectedDeadlineAt,
    lookupNow,
    pollingIds,
    pollGaveUp,
  ]);

  const postInFlight = selectedCaptureId !== null && pendingLookups.has(selectedCaptureId);
  const pollingThis = selectedCaptureId !== null && pollingIds.has(selectedCaptureId);
  const lookupRunning = selectedCapture !== null
    && selectedCapture.id === selectedCaptureId
    && lookupWithinWindow(selectedCapture, lookupNow);
  const showLookupWait = selectedCapture?.lookupStatus !== "finished"
    && (postInFlight || lookupRunning || pollingThis);
  const canLookup = selectedCapture?.id === selectedCaptureId &&
    selectedCapture?.status === "parsed" &&
    selectedCapture.items.some(itemNeedsLookup) &&
    !showLookupWait && !loadingDetail && !analyzing;

  const watchLookup = (id: string, requestedAt: string, deadlineAt: string | null) => {
    setSelectedCapture((current) => current?.id === id ? {
      ...current,
      lookupStatus: "running",
      lookupStartedAt: current.lookupStartedAt ?? requestedAt,
      lookupDeadlineAt: deadlineAt ?? current.lookupDeadlineAt,
    } : current);
    setPollGaveUp((current) => withoutId(current, id));
    setPollingIds((current) => withId(current, id));
  };

  const handleLookup = async () => {
    if (!selectedCaptureId || !canLookup || postInFlight) return;
    const id = selectedCaptureId;
    const requestedAt = new Date().toISOString();
    console.info("[lookup] button clicked", {
      captureId: id,
      unknown: selectedCapture?.items
        .filter(itemNeedsLookup)
        .map((item) => item.rawToken) ?? [],
    });
    setPendingLookups((current) => new Set(current).add(id));
    setToast(null);
    try {
      const res = await fetch(`/api/captures/${encodeURIComponent(id)}/lookup`, {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        if (res.status === 409 && body?.error?.code === "LOOKUP_IN_PROGRESS") {
          // The error body has no deadline. Hold the button until the detail
          // poll returns the claim's lookupDeadlineAt. The cap is only a stand-in.
          watchLookup(id, requestedAt, new Date(Date.now() + LOOKUP_RECLAIM_CAP_MS).toISOString());
          return;
        }
        throw new Error(body?.error?.message ?? `Ingredient lookup failed (${res.status})`);
      }
      const result = (await res.json()) as { lookupStatus?: string; lookupDeadlineAt?: string };
      if (result.lookupStatus === "running") {
        console.info("[lookup] response", { captureId: id, lookupStatus: "running" });
        watchLookup(id, requestedAt, result.lookupDeadlineAt ?? null);
      } else if (result.lookupStatus === "idle") {
        console.info("[lookup] response", { captureId: id, lookupStatus: "idle" });
        setPollingIds((current) => withoutId(current, id));
      } else {
        throw new Error("The lookup did not start.");
      }
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : "Unable to look up ingredients.",
        type: "error",
      });
    } finally {
      setPendingLookups((current) => withoutId(current, id));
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

  // A linked ingredient triggers the alert, including a preview that is still unknown.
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
            {showLookupWait ? (
              <p role="status" className="text-sm text-white">Looking up ingredients…</p>
            ) : canLookup && (
              <button
                type="button"
                onClick={() => void handleLookup()}
                className="inline-flex cursor-pointer items-center rounded-md border border-white bg-white px-4 py-2 text-sm font-bold text-forest shadow-sm hover:bg-ivory focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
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
                            <IngredientRegulatoryStatuses statuses={item.ingredient.regulatoryStatuses} />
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
