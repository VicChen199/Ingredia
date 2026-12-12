// Capture-read citations and regulatory entries, displayed in API order.
export interface IngredientEvidence {
  claimType: "safety" | "function" | "controversy";
  summary: string;
  sourceUrl: string;
  publisher: string;
  strength: "strong" | "moderate" | "limited";
  publishedOn: string | null;
}

export interface IngredientRegulatoryStatus {
  jurisdiction: string;
  statusText: string;
  authority: string;
  sourceUrl: string;
  asOfDate: string;
}

const claimLabels: Record<IngredientEvidence["claimType"], string> = {
  safety: "Safety",
  function: "Use",
  controversy: "Controversy",
};

const strengthLabels: Record<IngredientEvidence["strength"], string> = {
  strong: "Strong",
  moderate: "Moderate",
  limited: "Limited",
};

function sourceLocation(sourceUrl: string): URL | null {
  try {
    const url = new URL(sourceUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

export function IngredientSources({ evidence }: { evidence: IngredientEvidence[] }) {
  if (evidence.length === 0) return null;

  return (
    <ul className="mt-2 space-y-3 text-xs leading-relaxed [overflow-wrap:anywhere]">
      {evidence.map((citation, index) => {
        const source = sourceLocation(citation.sourceUrl);
        return (
          <li key={index}>
            <p className="text-forest">
              <span className="font-semibold">{claimLabels[citation.claimType]}</span>
              {" — "}{citation.summary}
            </p>
            <p className="mt-1 text-neutral-600">
              {strengthLabels[citation.strength]}{" · "}
              {source ? (
                <a
                  href={citation.sourceUrl}
                  className="rounded-xs text-forest underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest"
                >
                  {citation.publisher}
                </a>
              ) : citation.publisher}
              {citation.publishedOn && <> · {citation.publishedOn.slice(0, 4)}</>}
              {source && <> · {source.hostname.replace(/^www\./, "")}</>}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function IngredientRegulatoryStatuses({ statuses }: { statuses: IngredientRegulatoryStatus[] }) {
  if (statuses.length === 0) return null;

  return (
    <ul className="mt-2 space-y-1 text-xs leading-relaxed text-neutral-600 [overflow-wrap:anywhere]">
      {statuses.map((status, index) => (
        <li key={index}>
          {status.jurisdiction}: {status.statusText}{" · "}
          {sourceLocation(status.sourceUrl) ? (
            <a
              href={status.sourceUrl}
              className="rounded-xs text-forest underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest"
            >
              {status.authority}
            </a>
          ) : status.authority}
        </li>
      ))}
    </ul>
  );
}
