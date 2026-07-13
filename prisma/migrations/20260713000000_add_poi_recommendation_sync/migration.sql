-- The Gemini batch pipelines (transient parking, POI recommendations) share
-- the jobs table; "kind" tells each collect script which jobs are its own.
ALTER TABLE "transient_sync_jobs" ADD COLUMN "kind" VARCHAR(20) NOT NULL DEFAULT 'TRANSIENT';

CREATE INDEX "transient_sync_jobs_kind_status_idx" ON "transient_sync_jobs" ("kind", "status");

-- Pilot recommendation annotations on airport-POI links, populated by the
-- POI recommendations collect script from grounded Gemini search results.
ALTER TABLE "airport_pois" ADD COLUMN "pilotRecommended" BOOLEAN;
ALTER TABLE "airport_pois" ADD COLUMN "recommendationNote" TEXT;
