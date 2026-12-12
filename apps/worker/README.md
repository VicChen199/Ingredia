# @project/worker — the background worker

A long-running process that polls the jobs queue and processes messages. Runs
alongside the web app; in production it becomes an Azure Function (Week 12).

`encyclopedia-lookup` runs `runEncyclopediaLookup` for one capture. Any other
message type is logged and discarded.

## Dependencies

- `@project/db` — the Prisma client (for writing data)
- `@project/services` — queue client (polling) and storage (blob upload/download)
- `@project/log` — pino logger

## Consumers

No one imports the worker — it's a standalone entry point.

## Local dev

```bash
pnpm worker     # starts the polling loop
```

Requires Azurite (the queue) and the database server running. Start everything
together with `pnpm dev` from the repo root.

## Adding a handler

In `src/index.ts`, match `msg.type` before the discard log. Import the packages
you need (`@project/db`, `@project/services`) and implement the job logic.