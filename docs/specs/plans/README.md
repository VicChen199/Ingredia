# Plans

Working plans for a track. A plan is the session's map of the work. The spec is the source of truth after the behavior lands.

| Doc | What it covers |
|---|---|
| [google-authjs-sessions](google-authjs-sessions.md) | Implemented. The current contract is [`../auth.md`](../auth.md) |
| [catalog-row-inventory](catalog-row-inventory.md) | Seed rows for the current demo catalog, including evidence and US/EU status |
| [signature-category-rows](signature-category-rows.md) | Seed rows added for frozen meals, chips, candy, skincare, cleaners, and lipstick. Builds on the inventory |
| [encyclopedia-miss-backfill](encyclopedia-miss-backfill.md) | Historical alternative. Queue and worker fill-in for label tokens the alias match left unknown |
| [encyclopedia-lookup-in-request](encyclopedia-lookup-in-request.md) | Historical alternative. Lookup runs inside the POST and returns the finished capture |
| [encyclopedia-lookup-in-process-202](encyclopedia-lookup-in-process-202.md) | Implemented. Claim returns 202; the run continues in the web process; Analyze polls. The contract is [`../capture/encyclopedia-lookup.md`](../capture/encyclopedia-lookup.md) |
| [encyclopedia-lookup-preview](encyclopedia-lookup-preview.md) | Implemented. Profile preview first, claims second, preview stays on a missed page, per-token abort and reclaim deadline. The contract is [`../capture/encyclopedia-lookup.md`](../capture/encyclopedia-lookup.md) |
