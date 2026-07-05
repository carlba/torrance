# Ingest CLI — Specification

> Scope note: this narrows [§3.1 Initial Library Scan](./initial.md#31-initial-library-scan-populates-collection-from-existing-disk-state)
> of the main spec down to a first buildable slice: **storage setup + an `ingest` CLI command**
> that discovers release folders on disk and records them. TMDB resolution and `episode`/`series`
> matching are explicitly out of scope here, but season-pack matching (§6.2) is included as part of the ingest flow.

## 1. Goal

Given a configured library root on disk, walk it, find folders that represent a single release,
validate each folder name with [`release-parser`](https://www.npmjs.com/package/release-parser),
handle season-pack containers by descending into their episode subfolders, and persist valid
release folders to local storage — skipping and logging anything that fails to parse or can't be read.

## 2. Configuration

- New required env var: `LIBRARY_ROOT` — absolute path to the root of the on-disk TV library.
- New required env var: `DATABASE_URL` — Postgres connection string (e.g.
  `postgresql://torrance:torrance@localhost:5433/torrance`), consumed directly by Prisma's
  `postgresql` datasource.
- Both are added to `envSchema` in [`src/schema.ts`](../src/schema.ts) and consumed through the
  existing `getConfig`/`initConfig` pattern in [`src/lib/config.ts`](../src/lib/config.ts) — fail
  fast on startup if missing, per repo convention.

## 3. Storage

- Use [Prisma](https://www.prisma.io/) with the `postgresql` provider as the ORM — not raw SQL,
  not SQLite. Prisma Client and Prisma Migrate provide the schema/migration workflow.
- Naming convention: follow [`initial.md`](./initial.md#2-data-model-schema) — the actual database
  columns/tables are `snake_case`, matching the notation (`PK`/`FK`/`UQ`) and style used throughout
  the main spec's data model. The Prisma schema maps each `camelCase` field to its `snake_case`
  column via `@map(...)` / `@@map(...)`, so application code (Prisma Client) uses `camelCase` while
  the database itself stays consistent with the rest of the schema in `initial.md`.
- New file: `prisma/schema.prisma` defining the datasource (`postgresql`, `url = env("DATABASE_URL")`),
  generator, and the model below.
- New module: `src/lib/db.ts` exposing a lazily-initialized singleton `PrismaClient` instance
  (`getDatabase(): PrismaClient`), mirroring the singleton pattern already used for storage in the
  `cross-release-torrent` project, but backed by Prisma Client instead of `better-sqlite3`.
- New file: `docker-compose.yml` at the repo root, defining a `postgres` service (e.g.
  `postgres:16-alpine`) with a named volume for data persistence, host port `5433` mapped to
  container port `5432`, and `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB` matching
  `DATABASE_URL`, so local development has a one-command Postgres instance
  (`docker compose up -d postgres`) alongside the existing app `Dockerfile`.

### 3.1 `release` (`@@map("release")`)

> Notation matches [`initial.md`](./initial.md#2-data-model-schema): `PK` = primary key, `UQ` = unique constraint.
> This is a standalone staging table for this slice only — it is **not** the final `release` table
> from §2.3 of the main spec (which has an `episode_id` FK). It will be reconciled with that schema
> once TMDB/episode resolution lands in a follow-up issue.

| Column | Type | Notes |
|---|---|---|
| `id` | PK, integer | |
| `file_path` | text | `UQ`. Absolute path to the release folder on disk. |
| `name` | text | Raw folder name as found on disk (the string passed to `release-parser`). |
| `parsed_data` | text | JSON-serialized `release-parser` output for the folder. |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

- `file_path` is unique so re-running `ingest` is idempotent: already-ingested folders are
  skipped (e.g. via `upsert` or a pre-check) without erroring.
- Prisma Migrate (`prisma migrate dev` / `prisma migrate deploy`) manages schema changes instead of
  hand-written `CREATE TABLE IF NOT EXISTS` SQL.

## 4. Release folder detection & validation

- Add the `release-parser` dependency (same version family as used in `cross-release-torrent`).
- New module: `src/lib/release.ts` exposing a `parseReleaseFolder(folderName: string)` function
  that wraps `ReleaseParser(folderName)` in a try/catch and returns a discriminated result
  (`{ status: 'ok', release }` / `{ status: 'error', error }`), following the same shape as
  `parseRelease` in `cross-release-torrent`'s `src/release.ts`.
- **Validation rule for this slice**: a folder is considered a valid release folder if
  `release-parser` can parse its name without throwing. No additional business rules (e.g. group
  allow-listing, season-range rejection) are applied here — those are future refinements, not part
  of this task.

## 5. Directory walk algorithm

Recursively walk `LIBRARY_ROOT`. For each directory encountered (starting at the root's children):

1. Attempt `parseReleaseFolder(dirName)`.
2. If it succeeds (`status: 'ok'`):
   - Treat this directory as a release folder (a leaf) — **do not recurse into its
     subdirectories** (e.g. `Sample/`, `Proof/` are not release folders themselves).
   - Upsert a `release` row via Prisma Client (skip silently if `file_path` already exists).
3. If it fails (`status: 'error'`):
   - This directory is not itself a release folder (e.g. it's a series/season container).
     Recurse into its subdirectories to keep looking for release folders further down.
4. If a directory can't be read (permissions, broken symlink, etc.):
   - Log the error with the path and continue the walk — never abort the whole scan for one
     unreadable directory.

Season-pack containers are given special handling in this slice — a season-pack folder
whose own name parses as a season-pack container is descended into, and its inner per-episode
subfolders are discovered and ingested individually. The season-pack container itself is not
persisted as a release.

## 6. CLI

- Add the `commander` dependency.
- New entry point `src/cli.ts`, built to `dist/cli.js`. Per repo convention:
  - `package.json` gets a `bin` field: `{ "torrance": "dist/cli.js" }`.
  - A `prepare` script runs `npm run build` so `npm link` works locally.
- Command: `ingest`
  - Usage: `torrance ingest` (or `tsx src/cli.ts ingest` in development).
  - Runs the directory walk against `config.LIBRARY_ROOT`, writing results to the Postgres database
    at `config.DATABASE_URL` (started locally via `docker compose up -d postgres`).
  - Logs a summary on completion: number of releases ingested, number skipped (already known),
    number of folders that failed to parse or read.

## 7. Out of scope (deferred to later issues)

- TMDB series/episode resolution and the `series`/`episode` tables (§8 of the main spec).
- The `release`/`torrent`/`release_torrent` schema from §2.3–2.5 of the main spec.
- Season-pack matching (§6.2 of the main spec).
- Any automated search or download integration (§6, §9).
