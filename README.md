# Torrance

A local TV library ingest and torrent management tool.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start Postgres locally:
   ```bash
   docker compose up -d postgres
   ```
3. Copy environment variables:
   ```bash
   cp .env.example .env
   ```
4. Update `.env` with your library root path:
   ```env
   LIBRARY_ROOT=/path/to/your/library
   DATABASE_URL=postgresql://torrance:torrance@localhost:5433/torrance
   ```
5. Generate Prisma client and migrate the database:
   ```bash
   npm run prisma:generate
   npm run prisma:migrate:dev
   ```

## Build

```bash
npm run build
```

## CLI

Run the ingest command to scan the configured library root and persist discovered release folders:

```bash
npx torrance ingest
```

Or in development:

```bash
npx tsx src/cli.ts ingest
```

## Development

- `npm run test` — run tests
- `npm run lint` — lint source files
- `npm run format` — format files with Prettier
- `npm run build-watch` — rebuild on file changes

## Local Postgres

The repository includes `docker-compose.yml` to start a local Postgres database on host port `5433`.

Use `docker compose up -d postgres` to start it and `docker compose down` to stop it.

## Notes

- The ingest command currently scans the library root, validates release folders with `release-parser`, detects season-pack containers, and persists valid folders into Postgres.
- Environment variables are validated at startup via Zod.

