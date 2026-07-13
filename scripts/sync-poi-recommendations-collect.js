// Collect finished Gemini POI recommendation batches. For each airport:
//   1. Match each recommended place against POIs already in the DB near the
//      airport (no Places API cost).
//   2. Unmatched names fall back to one Places Text Search each.
//   3. Airports where Gemini found nothing fall back to the classic Nearby
//      Search flow.
// Travel metrics use the same distance-gated modes and freshness guard as the
// Places-first sync, so re-collections cost no Distance Matrix elements while
// stored metrics are fresh.
import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import { createScriptPrisma } from "./lib/db.js";
import { extractResponseText } from "./lib/gemini-utils.js";
import { listPoisNearPoint } from "./lib/postgis.js";
import {
  linkPoiToAirport,
  searchPlaceByText,
  syncAirportPoisFromPlaces,
  travelOriginFor,
  updateAirportPoiMetrics,
  upsertPlaceForAirport,
} from "./lib/poi-places-sync.js";
import { parseRecommendations } from "./lib/poi-recommendations.js";
import {
  calculateDistanceMeters,
  chooseNextPoiSyncAt,
  needsTravelMetricsRefresh,
  poiNamesMatch,
} from "./lib/sync-utils.js";

const args = new Set(process.argv.slice(2));

if (args.has("--help")) {
  console.log(
    "Usage: node scripts/sync-poi-recommendations-collect.js [--job-id=N] [--dry-run]"
  );
  console.log("");
  console.log("  --job-id=N   Collect a specific job (default: all pending POI jobs)");
  console.log("  --dry-run    Print what would be written, do not modify DB");
  process.exit(0);
}

const jobIdArg = [...args].find((a) => a.startsWith("--job-id="))?.replace("--job-id=", "");
const jobId = jobIdArg ? parseInt(jobIdArg, 10) : null;
const dryRun = args.has("--dry-run");

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GOOGLE_MAPS_SERVER_API_KEY = process.env.GOOGLE_MAPS_SERVER_API_KEY;

if (!GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is required");
if (!GOOGLE_MAPS_SERVER_API_KEY) {
  // Without Places we could still match known POIs, but unmatched names and
  // empty airports would be dropped on the floor mid-cycle. Fail fast instead;
  // the pending job survives and collect can rerun once the key is configured.
  throw new Error("GOOGLE_MAPS_SERVER_API_KEY is required");
}

const JOB_KIND = "POI";

// Recommendations are matched against POIs already stored within this radius.
const MATCH_RADIUS_METERS = 10000;
// Text Search bias circle, and the sanity cutoff for accepting its result —
// a resolved place farther than this from the field is a wrong match, not a
// pilot destination "near the airport".
const TEXT_SEARCH_BIAS_METERS = 15000;
const MAX_RESOLVED_DISTANCE_METERS = 25000;
// Radius for the Nearby Search fallback when Gemini finds nothing (matches
// the Places-first sync default).
const FALLBACK_RADIUS_METERS = 5000;

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
const prisma = createScriptPrisma();

try {
  const where = jobId
    ? { id: jobId, status: "PENDING", kind: JOB_KIND }
    : { status: "PENDING", kind: JOB_KIND };
  const jobs = await prisma.transientSyncJob.findMany({ where, orderBy: { createdAt: "asc" } });

  if (jobs.length === 0) {
    console.log("No pending POI jobs.");
    process.exit(0);
  }

  let anyFailed = false;

  for (const job of jobs) {
    console.log(`\n--- Job ${job.id}: ${job.geminiJobName} (submitted ${job.createdAt.toISOString()}) ---`);

    const batchJob = await ai.batches.get({ name: job.geminiJobName });
    const state = batchJob.state;
    console.log(`  State: ${state}`);

    if (state === "JOB_STATE_PENDING" || state === "JOB_STATE_RUNNING") {
      console.log("  Still in progress — check back later");
      continue;
    }

    if (state === "JOB_STATE_FAILED" || state === "JOB_STATE_CANCELLED" || state === "JOB_STATE_EXPIRED") {
      console.error(`  Job ended with terminal state: ${state}`);
      if (batchJob.error) {
        const msg = typeof batchJob.error === "string" ? batchJob.error : batchJob.error.message ?? JSON.stringify(batchJob.error);
        console.error(`  Error: ${msg}`);
      }
      if (!dryRun) {
        await prisma.transientSyncJob.update({ where: { id: job.id }, data: { status: "FAILED" } });
      }
      anyFailed = true;
      continue;
    }

    if (state !== "JOB_STATE_SUCCEEDED") {
      console.warn(`  Unknown state: ${state} — skipping`);
      continue;
    }

    const airports = JSON.parse(job.airportsJson);
    const inlinedResponses = batchJob.dest?.inlinedResponses ?? [];
    console.log(`  ${inlinedResponses.length} responses for ${airports.length} airports`);

    // Build code→airport map for metadata.key matching; fall back to positional index
    const airportByCode = new Map(airports.map((a) => [a.code, a]));

    let processed = 0;
    let fellBack = 0;
    let failed = 0;

    for (let i = 0; i < inlinedResponses.length; i++) {
      const inlined = inlinedResponses[i];
      const airport = airportByCode.get(inlined.metadata?.key) ?? airports[i];

      if (!airport) {
        console.warn(`  Response[${i}] has no matching airport`);
        failed++;
        continue;
      }

      if (inlined.error) {
        // Leave the airport's schedule untouched so it re-enters the queue
        console.warn(`  ${airport.code}: request error — ${inlined.error} (will retry next batch)`);
        failed++;
        continue;
      }

      // `inlined.response` is a plain object from batches.get(), so the SDK's
      // `.text` getter is absent — walk candidates/parts ourselves.
      const text = extractResponseText(inlined.response);
      const recommendations = parseRecommendations(text);

      try {
        const outcome = await processAirport(airport, recommendations);
        if (outcome === "fallback") fellBack++;
        else processed++;
      } catch (err) {
        console.error(`  ${airport.code}: failed — ${err.message} (will retry next batch)`);
        failed++;
      }
    }

    if (!dryRun) {
      await prisma.transientSyncJob.update({
        where: { id: job.id },
        data: { status: "DONE" },
      });
    }

    console.log(`\n  Done — recommended: ${processed}  places-fallback: ${fellBack}  failed: ${failed}`);
    if (failed > 0) anyFailed = true;
  }

  if (anyFailed) process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}

/**
 * Apply one airport's recommendations. Returns "recommended" when Gemini
 * results drove the sync, "fallback" when the Places flow had to.
 */
async function processAirport(airport, recommendations) {
  const totalRecs = recommendations.RESTAURANT.length + recommendations.ATTRACTION.length;

  // Nothing recommended → classic Places flow so the airport still gets POIs.
  if (totalRecs === 0) {
    console.log(`  ${airport.code}: no recommendations — falling back to Places Nearby Search`);
    let found = 0;
    for (const requestedType of ["RESTAURANT", "ATTRACTION"]) {
      found += await syncAirportPoisFromPlaces({
        prisma,
        apiKey: GOOGLE_MAPS_SERVER_API_KEY,
        airport,
        requestedType,
        radiusMeters: FALLBACK_RADIUS_METERS,
        dryRun,
      });
    }
    await markAirportSynced(airport, { zeroResults: found === 0 });
    return "fallback";
  }

  console.log(
    `  ${airport.code}: ${recommendations.RESTAURANT.length} restaurant / ${recommendations.ATTRACTION.length} attraction recommendation(s)`
  );

  const nearbyPois = await listPoisNearPoint(prisma, {
    latitude: airport.latitude,
    longitude: airport.longitude,
    radiusMeters: MATCH_RADIUS_METERS,
  });

  const metricUpdatePromises = [];

  for (const requestedType of ["RESTAURANT", "ATTRACTION"]) {
    for (const rec of recommendations[requestedType]) {
      const resolved = await resolveRecommendation(airport, rec, requestedType, nearbyPois);
      if (!resolved) continue;

      if (dryRun) {
        console.log(`    [dry-run] would link "${rec.name}" (${resolved.source})`);
        continue;
      }

      const { airportPoi, distanceMeters, latitude, longitude } = resolved;

      if (needsTravelMetricsRefresh(airportPoi.lastCalculatedAt)) {
        metricUpdatePromises.push(
          updateAirportPoiMetrics({
            prisma,
            apiKey: GOOGLE_MAPS_SERVER_API_KEY,
            airportPoiId: airportPoi.id,
            origin: travelOriginFor(airport),
            destination: { latitude, longitude },
            straightLineDistanceMeters: distanceMeters,
          })
        );
      }
    }
  }

  await Promise.all(metricUpdatePromises);
  await markAirportSynced(airport, { zeroResults: false });
  return "recommended";
}

/**
 * Turn a recommendation into a linked airport POI. Cheapest path first:
 * a known POI near the airport with a matching name costs nothing; otherwise
 * one Places Text Search resolves the name to a real place.
 */
async function resolveRecommendation(airport, rec, requestedType, nearbyPois) {
  const match = nearbyPois.find(
    (poi) => poi.type === requestedType && poiNamesMatch(poi.name, rec.name)
  );

  if (match) {
    console.log(`    "${rec.name}" matched existing POI "${match.name}" (no Places call)`);
    if (dryRun) {
      return { source: "existing POI", airportPoi: {}, distanceMeters: 0, latitude: match.latitude, longitude: match.longitude };
    }
    const link = await linkPoiToAirport({
      prisma,
      airport,
      poiId: match.id,
      poiLatitude: match.latitude,
      poiLongitude: match.longitude,
      pilotRecommended: true,
      recommendationNote: rec.note,
    });
    return { source: "existing POI", ...link, latitude: match.latitude, longitude: match.longitude };
  }

  // Fall back to the Places API for names we don't already know.
  const queryParts = [rec.name, rec.locationHint, airport.city, airport.state].filter(Boolean);
  const place = await searchPlaceByText({
    apiKey: GOOGLE_MAPS_SERVER_API_KEY,
    query: queryParts.join(", "),
    center: { latitude: airport.latitude, longitude: airport.longitude },
    radiusMeters: TEXT_SEARCH_BIAS_METERS,
  });

  const location = place?.location;
  if (typeof location?.latitude !== "number" || typeof location?.longitude !== "number") {
    console.log(`    "${rec.name}": no Places match — skipping`);
    return null;
  }

  const distanceMeters = calculateDistanceMeters(
    { latitude: airport.latitude, longitude: airport.longitude },
    { latitude: location.latitude, longitude: location.longitude }
  );
  if (distanceMeters > MAX_RESOLVED_DISTANCE_METERS) {
    console.log(
      `    "${rec.name}": resolved ${(distanceMeters / 1000).toFixed(0)} km away — rejecting as a wrong match`
    );
    return null;
  }

  console.log(`    "${rec.name}" resolved via Places Text Search → "${place.displayName?.text ?? place.id}"`);

  if (dryRun) {
    return { source: "text search", airportPoi: {}, distanceMeters, latitude: location.latitude, longitude: location.longitude };
  }

  const result = await upsertPlaceForAirport({
    prisma,
    airport,
    place,
    requestedType,
    pilotRecommended: true,
    recommendationNote: rec.note,
  });
  return result ? { source: "text search", ...result } : null;
}

async function markAirportSynced(airport, { zeroResults }) {
  if (dryRun) return;

  await prisma.airport.update({
    where: { id: airport.id },
    data: zeroResults
      ? {
          lastPoiSyncAt: new Date(),
          syncPriority: Math.min((airport.syncPriority ?? 100) + 50, 1000),
          nextPoiSyncAt: chooseNextPoiSyncAt({ desiredCycleDays: 365 }),
        }
      : {
          lastPoiSyncAt: new Date(),
          nextPoiSyncAt: chooseNextPoiSyncAt({ desiredCycleDays: 90 }),
        },
  });
}
