---
type: infrastructure
---
# Environment

## Purpose

`.env` is local and gitignored. `.env.example` is the shape of that file: names and comments, no secret values. `pnpm dev` starts local Postgres and Azurite with no env file. Copy `.env.example` to `.env` when a knob below is needed.

## Shape

Commented lines in `.env.example` are optional. Uncomment a line only to set that knob. Do not commit `.env`.

Google sign-in and the session cookie use three names:

- `AUTH_GOOGLE_ID`
- `AUTH_GOOGLE_SECRET`
- `AUTH_SECRET`

The maintainer of this repository already has the current values for those three. Ask them. Do not invent values, and do not paste the values into docs, issues, or chat.

Other knobs, all optional for local dev:

- `PGLITE_DATA_DIR` — tests only. `memory://` runs Postgres in-process.
- `DATABASE_URL` — unset uses `postgresql://postgres:postgres@127.0.0.1:5433/postgres`. Set it to point the same code at another Postgres.
- `PG_POOL_MAX` — pool size. Shared class servers keep this at 1.
- `AZURE_STORAGE_CONNECTION_STRING` — unset uses Azurite. Set it to use a real Azure storage account.
- `LOG_LEVEL` — `debug`, `info`, `warn`, or `error`.

## Optional language-model configuration

Label cleanup ([process](capture/process.md), ADR-0014) reads three optional
server-only settings. Encyclopedia lookup ([encyclopedia lookup](capture/encyclopedia-lookup.md))
reads those same three, unless a matching `LOOKUP_` name below is non-empty.
For the Next.js development app, place them in the gitignored
`apps/web/.env.local`. The lookup runs in the web process, so it reads that
same file. None is ever prefixed with `NEXT_PUBLIC_`. Unset `LLM_BASE_URL`
skips label cleanup's model call.

- `LLM_BASE_URL` — an OpenAI-compatible endpoint ending in `/v1`, such as the
  Classroom AI URL. Unset means no model call for label cleanup. Encyclopedia
  lookup also skips the model when this and `LOOKUP_LLM_BASE_URL` are both unset.
- `OPENAI_API_KEY` — the team key, sent as a bearer token when set. OCR does
  not use it; setting it alone does not enable cleanup.
- `LLM_MODEL` — the model name, `generate` on Classroom AI.

Encyclopedia lookup can point at a different endpoint without changing label
cleanup. A non-empty value overrides that one setting for the lookup only.
A blank value leaves the shared name in place.

- `LOOKUP_LLM_BASE_URL` — overrides `LLM_BASE_URL` for encyclopedia lookup.
- `LOOKUP_OPENAI_API_KEY` — overrides `OPENAI_API_KEY` for encyclopedia lookup.
- `LOOKUP_LLM_MODEL` — overrides `LLM_MODEL` for encyclopedia lookup. When both
  model names are unset, the lookup uses `generate`.

Compose does not forward these settings to containers. Restart the
development server after editing environment values. The lookup has no
separate worker process to configure.

## Docker Compose

Both Compose files require `AUTH_SECRET`, `AUTH_GOOGLE_ID`, and
`AUTH_GOOGLE_SECRET` from the shell or the untracked `.env`. They do not
load that file into the image. `WEB_PORT` optionally changes the loopback
host port from 3000.

`compose.yaml` supplies its own local Postgres and Azurite connection strings;
host-process `DATABASE_URL` and `AZURE_STORAGE_CONNECTION_STRING` values are
not used by this stack. Its auth origin is `http://localhost:<WEB_PORT>`.

`compose.prod.yaml` additionally requires:

- `APP_IMAGE` — the tested, full GHCR commit tag; shared by web and migrations.
- `POSTGRES_PASSWORD` — a strong URL-safe password, such as random hex. It is
  embedded in the internal database URL and must not contain URI delimiters.
- `AUTH_URL` — the public HTTPS origin, matching the Google OAuth callback.
- `AZURE_STORAGE_CONNECTION_STRING` — the real Azure storage account.

`AUTH_TRUST_HOST=true` is set by both Compose files. The production web port
is loopback-only and requires a trusted HTTPS reverse proxy on the VPS.
The production database password initializes a new volume; changing the
environment variable alone does not rotate an existing database password.

## Local certificate trust

If Node reports `UNABLE_TO_VERIFY_LEAF_SIGNATURE` while contacting an HTTPS
provider, `NODE_EXTRA_CA_CERTS` can point to a PEM bundle of certificates already
trusted by the local machine. Set it in the shell before starting `pnpm dev`;
Node reads it at startup, so putting it in Next.js `.env.local` is too late.
Turborepo passes this setting through to app processes. The bundle is local and
is not committed. TLS certificate verification remains enabled.

## Verify

`.env` is listed in `.gitignore`. `.env.example` names `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, and `AUTH_SECRET` and contains no secret values.
Both Compose configurations validate with their documented variables.
Production configuration fails when a required image, credential, public
origin, or storage connection string is absent.

## Key ADRs

- [ADR-0008](../adr/0008-azurite-seam.md) — Azurite when the storage connection string is unset.
- [ADR-0005](../adr/0005-pglite-tests.md) — PGlite when tests set `PGLITE_DATA_DIR`.
