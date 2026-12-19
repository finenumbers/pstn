---
description: Project architecture, invariants, database migration rules, API contracts, and release workflow for PSTN Analytics.
---

# PSTN Analytics — Agent Rules

Веб-сервис аналитики телефонного плана нумерации РФ (UI заголовок: **«Телефонная нумерация России»**, продукт/Docker/репо: **PSTN Analytics**, `finenumbers/pstn`, порт `5555`).

## Stack & Runtime

- **Framework:** Next.js 15 (`output: "standalone"`), React 19, TypeScript (`strict: true`), Tailwind CSS 4, shadcn/ui, TanStack Table / Query / Virtual.
- **Database:** PostgreSQL 16 + Drizzle ORM (`packages/db/schema/numberRanges.ts`), two connection pools in `packages/db/index.ts` (`DB_POOL_MAX=10` API, `DB_IMPORT_POOL_MAX=4` import).
- **Target Runtime:** Node.js **26** (used in `Dockerfile` and `.github/workflows/ci.yml`).
- **Docker-first local DB:** use `npm run docker:dev-db` (`docker-compose.dev.yml`) for local PostgreSQL.

## Repository Layout

- `app/` — App Router pages (`app/(dashboard)/ranges/page.tsx`), Server Actions (`app/actions/import.ts`), HTTP API routes (`app/api/**`).
- `components/ranges/` — main UI (`/ranges`: table, column header filters, KPI bar, dataset selector, import/export progress, diff detail dialog, external API dialog).
- `hooks/` — TanStack Query hooks and URL/debounce state helpers.
- `lib/` — pure domain/UI helpers (API client/errors/auth/rateLimit, filters, URL sync, XLSX export, DaData/Yandex Maps URLs, table layout/highlight).
- `packages/shared/` — Zod schemas and shared contracts (`filters.schema.ts`, `dataset.schema.ts`, `import.schema.ts`, `lookup.schema.ts`).
- `packages/db/` — Drizzle schema, raw SQL migrations (`packages/db/migrations/*.sql`), and query builders (`packages/db/queries/`).
- `packages/import/` — CSV download/hash/parse/load, O(n) range diff, staging swap, OPR register loader, DaData legal address enrichment, stale job recovery.
- `packages/export/` — async XLSX export worker (`pstn_exports` volume, 6h TTL) and startup stale-job recovery.
- `scripts/` — `migrate.ts`, `docker-entrypoint.sh`, `scheduler-entrypoint.sh`, `import-opr-csv.ts`, `rebuild-dictionaries.ts`, `deploy.sh`, `backup-db.sh`.
- `docs/` — canonical documentation (`docs/README.md` index).

## Core Domain & Data Invariants

1. **Single active plan + daily diffs:** PostgreSQL stores one active plan (`number_ranges`) and per-day diff snapshots (`dataset_snapshots` + `number_range_diffs`, `UNIQUE (load_date)` in `Europe/Moscow`). Historical full snapshots (`number_range_full_snapshots`, `dataset=full:*`, `asOf`) were removed in `0023_drop_full_snapshots.sql` — do not reintroduce or accept them.
2. **No `Region` column:** Removed in `0022_drop_region.sql`. Keep parsing and discarding the CSV «Регион» column so «Территория ГАР» and «ИНН» stay aligned; store `gar_territory` 1:1 (trimmed).
3. **Import pipeline (`packages/import/importWorker.ts`):**
   - Guarded by `pg_advisory_xact_lock` (single concurrent import).
   - SHA256 hash gate against `dataset_meta.source_hashes` → `skipped` (`skipReason: "unchanged"`) without touching `number_ranges`.
   - Load 4 MinDigital CSVs sequentially into unindexed `number_ranges_staging` → validate completeness → compute ABC gaps → O(n) diff against `import_diff_old` → atomic swap → write diff snapshot only if `segments.length > 0` → bind OPR/UVR → enrich `party_addresses` via DaData.
   - DaData errors or missing `DADATA_API_KEY` must never fail or roll back a completed plan import.
   - `opendata.digital.gov.ru` uses MinDigital CA: `Dockerfile` installs `certs/mincifry/*.crt` and sets `NODE_OPTIONS=--use-openssl-ca`.
4. **OPR register (`УВр Антифрод`):** Bundled at `data/opr/OPR_2026_06_18_00_00_00.csv`, loaded on startup (`instrumentation.ts`) and after CSV import. `.gitignore` ignores `/data/*` except `/data/opr/*.csv` so OPR CSV updates track normally in git.
5. **XLSX export:**
   - Sync `GET /api/export/ranges` only for `≤ 25,000` rows; larger exports must use async `POST /api/export/jobs` (1 concurrent job).
   - Always sanitize string cells via `lib/export/sanitizeSpreadsheetCell.ts` (formula injection protection).
   - Write `legalAddress` as plain text (not hyperlinks) to avoid Excel's hyperlink limit.
6. **Filter & pagination semantics:**
   - Array query separator: `|||`.
   - `filters.abc` and `filters.garTerritory`: **Coverage AND**, max 20 values.
   - `filters.operator`, `filters.inn`, `filters.uvrAntifraud`, `filters.changedFields`: **OR**, max 50 values.
   - `GET /api/ranges` accepts `pageSize` up to `500` (UI requests `50`); `/api/v1/lookup*` max `pageSize` is `100`.

## Database & Migrations

- **Never** use `npm run db:push` (`drizzle-kit push`) for CI or production.
- Add schema changes as numbered raw SQL files in `packages/db/migrations/NNNN_<description>.sql` and update `packages/db/schema/numberRanges.ts` to match.
- Apply migrations with `npm run db:migrate` (`scripts/migrate.ts`), tracked in `schema_migrations`.
- **Never** run DB integration tests (`tests/db/*`, `tests/import/*`) against a production `DATABASE_URL` — `truncateRangeTables()` wipes tables.

## Security & API Contracts

- **Perimeter-first:** No in-app user login/sessions. Internal API and `/ranges` UI rely on NGINX Proxy Manager Access List.
- **Import auth:** Manual UI import uses Server Actions (`app/actions/import.ts`: `startImportFromUi`, `getImportStatusFromUi`), so `IMPORT_SECRET` on `POST /api/import` (used by `finenumbers-pstn-scheduler` cron and external curl) works alongside UI.
- **External lookup auth:** `/api/v1/lookup`, `/api/v1/lookup/search`, `/api/v1/lookup/by-inn` require `Authorization: Bearer <EXTERNAL_API_KEY>` or `X-Api-Key` checked via timing-safe `lib/api/safeEqual.ts`.
- **Error localization:** Internal API (`/api/*`) and UI errors must be in **Russian** (`lib/api/errors.ts`, `lib/api/mapApiError.ts`); external `/api/v1/lookup*` errors stay in **English**. Never expose raw stack traces or internal errors in production (`internalServerError()`).
- **Secrets & health:** Never log `EXTERNAL_API_KEY`, `IMPORT_SECRET`, `DADATA_API_KEY`, or raw DaData payloads. Keep `GET /api/health` minimal (`{ status, database }`) in production unless `HEALTH_VERBOSE=1`, and do not display app version in production UI.
- **Portainer compose (`docker-compose.portainer.yml`):** Must remain self-contained (no host bind mounts, no `build:`, image `ghcr.io/finenumbers/pstn:latest`).

## Verification & Release Workflow

Run checks before claiming work is done:

```bash
npm run lint          # eslint . --max-warnings 0
npx tsc --noEmit      # strict TypeScript check
npm test              # Vitest (set DATABASE_URL to dev Docker PG to run DB tests)
npm run audit         # npm audit --audit-level=high (CI gate)
```

For UI, routing, or Next.js config changes, also verify `npm run build` and `npm run test:e2e`.

**Release convention (matching git history):**
1. Bump `version` in `package.json` and `package-lock.json`.
2. Prepend release notes (in Russian) to `CHANGELOG.md` and update affected docs in `docs/`.
3. Commit with a concise English subject ending in `(v0.x.y)` and tag `v0.x.y`.
4. Push to `main` triggers `.github/workflows/ci.yml` → `.github/workflows/docker-publish.yml` (publishes to GHCR).
