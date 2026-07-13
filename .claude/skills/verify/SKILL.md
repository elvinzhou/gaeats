---
name: verify
description: How to run gaeats sync scripts end-to-end against a local PostGIS database with mocked Google APIs.
---

# Verifying gaeats sync scripts

The sync scripts (`scripts/sync-*.js`) need Postgres+PostGIS and Google Maps
API credentials. Both can be faked locally:

## Database

```bash
apt-get update -q && apt-get install -y postgresql-16-postgis-3   # if missing
su postgres -c "/usr/lib/postgresql/16/bin/initdb -D /var/lib/postgresql/pgdata -U postgres --auth=trust"
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/lib/postgresql/pgdata -l /var/lib/postgresql/pg.log -o '-p 5433' start"
psql -h localhost -p 5433 -U postgres -c "CREATE DATABASE gaeats;"
for m in prisma/migrations/0_init prisma/migrations/2026*; do
  psql -h localhost -p 5433 -U postgres -d gaeats -v ON_ERROR_STOP=1 -q -f "$m/migration.sql"
done
```

Seed airports directly with SQL. Airports are eligible for POI sync when
`facilityType='AIRPORT'`, `transientStorageHangar=true`, and `nextPoiSyncAt`
is NULL or past. Set `location` with
`ST_GeomFromText('POINT(lon lat)', 4326)::geography`. Only `code`, `name`,
`city`, `updatedAt` are required NOT NULL columns.

## Google API mock

Write a preload module that replaces `globalThis.fetch` for
`places.googleapis.com` and `maps.googleapis.com/maps/api/distancematrix`
and logs each request to a JSONL file, then run the real CLI:

```bash
DIRECT_URL="postgresql://postgres@localhost:5433/gaeats" \
GOOGLE_MAPS_SERVER_API_KEY="mock-key" \
MOCK_LOG=/path/to/calls.jsonl \
node --experimental-transform-types --import /path/to/mock-fetch.mjs \
  scripts/sync-google-pois.js --type=RESTAURANT --limit=5
```

`--experimental-transform-types` is required (the generated Prisma client is
TypeScript). Prisma talks to the real local Postgres; only HTTP is stubbed.

## Gemini batch mock

The `@google/genai` SDK also uses global `fetch`, so the same preload can
fake the batch pipelines (`sync-poi-recommendations-*.js`,
`sync-transient-info-*.js`). REST shapes the SDK expects (mldev backend):

- create: POST `.../v1beta/models/{model}:batchGenerateContent`; requests are
  at `body.batch.inputConfig.requests.requests`; respond
  `{ name: "batches/<id>", metadata: { state: "BATCH_STATE_PENDING" } }`.
- get: GET `.../v1beta/batches/<id>`; respond with `name` plus
  `metadata.state` (`BATCH_STATE_SUCCEEDED` etc. — the SDK converts to
  `JOB_STATE_*`) and results under
  `metadata.output.inlinedResponses.inlinedResponses[]`, each
  `{ metadata: { key }, response: { candidates: [{ content: { parts: [{ text }] } }] } }`.

## Gotchas

- `pnpm install --frozen-lockfile --ignore-scripts` avoids the postinstall
  (wrangler typegen + prisma generate); the generated client is committed.
- Assert on the JSONL log for billed-call counts (Distance Matrix bills per
  mode per pair) and on the DB for `nextPoiSyncAt` / `airport_pois` metrics.
- Re-running the same command is the test for scheduling: a synced airport
  must not be picked up again until its cycle elapses.
