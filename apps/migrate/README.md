# @project/migrate — the migration CLI and seed script

One-shot tools for managing the database schema and seed data. CI uses these
against a Postgres service container; local dev rarely needs them because the
db-server auto-applies migrations on boot.

## What it does

| Script | Command | Purpose |
|---|---|---|
| `src/index.ts` | `pnpm db:migrate` | Apply pending migrations over the wire |
| `src/seed.ts` | `pnpm db:seed` | Seed the demo catalog |

## Dependencies

- `@project/db` — `applyMigrations` for running SQL migration files
- `pg` — the PostgreSQL client driver

## Consumers

Developers and CI. No code imports from `@project/migrate`.

## Local dev

```bash
pnpm db:migrate      # apply pending migrations
pnpm db:seed         # seed demo data (safe to re-run — upserts)
```

Requires the database server running (start it with `pnpm dev` or `pnpm db:dev`).

## The seed data

`pnpm db:seed` runs `src/seed.ts` and creates no user. The seed upserts catalog
rows from `src/catalog/`: the demo nine (gluten, sweeteners, and artificial
colors) and signature ingredients for frozen meals, chips and savory snacks,
candy and chocolate, skincare, everyday surface cleaners, and lipstick, with
aliases, profiles, ingredient flags, and the evidence and regulatory rows the
catalog lists. Agave syrup has no evidence or regulatory row. It does not
create captures. Sign-in creates the user. Safe to re-run, and it still
removes the deprecated fragrance and comedogenic ids. The fragrance allergen
flag is `flag-fragrance-allergen`. The catalog track stays future.