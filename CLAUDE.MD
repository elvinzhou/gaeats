Always use context7 when I need code generation, setup or
configuration steps, or library/API documentation. This means
you should automatically use the Context7 MCP tools to resolve
library id and get library docs without me having to
explicitly ask.

##CODING Practices
Ensure each feature delivered has testing to accompany it to ensure that future updates do not impact current functionality.
Ensure all code is commented per best practices.
Update CLAUDE.MD as needed.

##Technology Stack
- **Frontend**: React Router v7 (framework mode)
- **Runtime**: Cloudflare Workers (edge deployment)
- **Database**: Prisma Postgres with PostGIS extension
- **ORM**: Prisma v7 with Accelerate for edge caching
- **Maps**: Google Maps JavaScript API via @vis.gl/react-google-maps
- **Testing**: Vitest with unit tests
- **Styling**: Tailwind CSS v4

##Transient Parking Sync (Gemini Batch)
- Pipeline: `sync-transient-info-submit.js` queues a Gemini batch (one grounded
  request per airport) and saves a PENDING `transientSyncJob`;
  `sync-transient-info-collect.js` reads the finished batch, writes notes to
  `airports`, and marks the job DONE. Submit skips while a PENDING job exists,
  so collect MUST run for the pipeline to keep moving.
- Webhook-driven collect: Gemini fires a Standard Webhooks-signed POST to
  `app/routes/api.webhooks.gemini-batch.ts` on `batch.succeeded`/`batch.failed`,
  which dispatches the collect workflow (its only trigger — there is no cron, so
  a missed webhook is re-run manually via `workflow_dispatch`). Register the
  webhook once: `node scripts/register-gemini-webhook.js --uri=<deployed-url>/api/webhooks/gemini-batch`,
  then store the returned signing secret as the Worker's `WEBHOOK_SIGNING_SECRET`
  (`wrangler secret put WEBHOOK_SIGNING_SECRET`). The handler verifies the
  `webhook-id`/`webhook-timestamp`/`webhook-signature` headers over the raw body
  (`app/utils/standardWebhooks.server.ts`, guarded by `standardWebhooks.test.ts`).
  The "thin" payload is `{ type, data: { id } }`.
- `.text` getter trap: `GenerateContentResponse.text` is a *getter* that only
  exists on live SDK instances. Batch results from `batches.get()` are plain
  JSON (`dest.inlinedResponses[i].response`), so `.text` is `undefined` there —
  reading it made collect report "no transient info found" for every airport.
  Use `extractResponseText()` from `scripts/lib/gemini-utils.js`, which walks
  `candidates[0].content.parts[].text` (guarded by `gemini-utils.test.js`).
- Ramp/FBO coordinate resolution: `rampLatitude`/`rampLongitude` are resolved by
  `resolveRampCoordinates()` (`scripts/lib/ramp-coordinates.js`), NOT by asking
  GPT-4o to guess from the airport reference point (ARP). Given only the ARP +
  prose, GPT-4o just echoed the ARP back (the geometric runway center, never
  where pilots park). The resolver branches on the description:
  - Points at a transient **ramp/apron** (airports often have both a ramp AND an
    FBO — the ramp must win): locate the real apron from OSM `aeroway=apron`
    (`fetchOsmAprons` + `chooseApron`, choosing by named cardinal side, proximity
    to the matched FBO, or a transient/GA name tag), then Google Places, then
    GPT-4o anchored, then the FBO as a proxy.
  - Is about the **FBO** only: snap to the named FBO's verified coordinate from
    `airport_fbos`; else generic-FBO → nearest known FBO; else Google Places /
    GPT-4o / nearest FBO.
  Any Places/GPT-4o result within ~60 m of the ARP is rejected as an ARP-echo,
  and anything implausibly far from the field is discarded. OSM Overpass needs no
  key; Google Places needs `GOOGLE_MAPS_SERVER_API_KEY`. The Gemini prompt also
  returns an `fboName` field to strengthen FBO matching. Guarded by
  `ramp-coordinates.test.js`.

##POI Recommendations Sync (Gemini Batch, Places fallback)
- Primary POI pipeline since the Places-first cron was retired:
  `sync-poi-recommendations-submit.js` (daily cron, default 25 airports with
  transient parking per batch) queues one grounded Gemini request per airport
  asking what restaurants/attractions pilots recommend; the shared Gemini
  webhook dispatches `poi-recommendations-collect.yml` on completion.
- Collect resolves each recommendation cheapest-first: (1) name-match against
  POIs already within 10 km (`listPoisNearPoint` + `poiNamesMatch`, zero API
  cost), (2) one Places Text Search for unmatched names — results >25 km from
  the field are rejected as wrong matches, (3) full Places Nearby Search
  fallback only when Gemini finds nothing for an airport. Matches set
  `airport_pois.pilotRecommended`/`recommendationNote` (surfaced as the
  "Pilot pick" badge in AirportPanel, boosted in `findPoisNearAirportQuery`).
- Both Gemini pipelines share `transient_sync_jobs`, split by `kind`
  (TRANSIENT vs POI); every submit/collect query MUST filter on kind or it
  will consume the other pipeline's jobs. The webhook can't tell pipelines
  apart (thin payload), so it dispatches every collect workflow and each
  no-ops when it has no pending jobs of its kind.
- Cost controls live in `scripts/lib/poi-places-sync.js` + `sync-utils.js`:
  travel metrics are skipped while `lastCalculatedAt` is under a year old,
  Distance Matrix modes are gated by straight-line distance (no transit,
  walking ≤2.5 km, biking ≤4 km), and re-syncs schedule a flat 90 days out
  (365 on zero results). `sync-google-pois.js` remains as the manual
  Places-first tool (`poi-sync.yml`, workflow_dispatch only).

##Google Maps Integration
- Uses @vis.gl/react-google-maps (v1.7.1) for React integration
- Supports satellite view, hybrid view, and street view
- Multi-modal directions: walking, biking, transit, driving
- Turn-by-turn navigation with step-by-step instructions
- API Key configured via VITE_GOOGLE_MAPS_API_KEY environment variable
- Map ID note: Advanced Markers (the pins) require a *valid* cloud Map ID,
  configured via VITE_GOOGLE_MAPS_MAP_ID. An invalid/placeholder ID makes pins
  mis-project (wrong location, wrong effective zoom). Falls back to Google's
  `DEMO_MAP_ID` when unset. Guarded by the GoogleMapComponent test.
- CSS conflict note: Tailwind's Preflight reset (`img { max-width: 100% }` and
  global `box-sizing: border-box`) distorts map tiles and mis-projects markers
  (wrong location, clustered, not panning with the map). The `<Map>` element
  carries a `google-maps-container` class whose scoped reset in `app/app.css`
  restores the box model Google Maps expects. Do not remove either half; the
  contract is guarded by `app/components/__tests__/GoogleMapComponent.test.ts`. 