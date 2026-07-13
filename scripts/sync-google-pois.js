// Places-first POI sync: Nearby Search per due airport. Since the Gemini
// recommendations pipeline (sync-poi-recommendations-*.js) became the
// scheduled path, this script is the manual/fallback tool — its collect step
// also reuses the same per-airport flow via scripts/lib/poi-places-sync.js.
import "dotenv/config";
import { createScriptPrisma } from "./lib/db.js";
import { listAirportsForPoiSync } from "./lib/postgis.js";
import { syncAirportPoisFromPlaces } from "./lib/poi-places-sync.js";
import {
  chooseNextPoiSyncAt,
  filterDueAirports,
  normalizePoiType,
} from "./lib/sync-utils.js";

const args = new Set(process.argv.slice(2));

if (args.has("--help")) {
  console.log(
    "Usage: node scripts/sync-google-pois.js [--airport=KPAO] [--type=RESTAURANT|ATTRACTION] [--radius=5000] [--limit=5] [--dry-run]"
  );
  process.exit(0);
}

const airportFilter = [...args]
  .find((arg) => arg.startsWith("--airport="))
  ?.replace("--airport=", "")
  .toUpperCase();
const requestedType = normalizePoiType(
  [...args].find((arg) => arg.startsWith("--type="))?.replace("--type=", "")
);
const radiusMeters = Number.parseInt(
  [...args].find((arg) => arg.startsWith("--radius="))?.replace("--radius=", "") ??
    "5000",
  10
);
const limit = Number.parseInt(
  [...args].find((arg) => arg.startsWith("--limit="))?.replace("--limit=", "") ?? "5",
  10
);
const dryRun = args.has("--dry-run");

const apiKey = process.env.GOOGLE_MAPS_SERVER_API_KEY;

if (!apiKey) {
  throw new Error("Set GOOGLE_MAPS_SERVER_API_KEY before running Google POI sync.");
}

const prisma = createScriptPrisma();

try {
  const airports = await listAirportsForPoiSync(prisma, airportFilter);

  const dueAirports = airportFilter ? airports : filterDueAirports(airports, { limit });

  console.log(
    `syncing ${dueAirports.length} airport(s) for ${requestedType.toLowerCase()} refresh`
  );

  let failed = 0;

  for (const airport of dueAirports) {
    let foundCount;
    try {
      foundCount = await syncAirportPoisFromPlaces({
        prisma,
        apiKey,
        airport,
        requestedType,
        radiusMeters,
        dryRun,
      });
    } catch (err) {
      console.error(`${airport.code}: Places API error — skipping. ${err.message}`);
      failed++;
      continue;
    }

    // ZERO-RESULT BACKOFF
    if (foundCount === 0) {
      console.log(`${airport.code}: Zero results found. Backing off for 1 year.`);
      if (!dryRun) {
        await prisma.airport.update({
          where: { id: airport.id },
          data: {
            lastPoiSyncAt: new Date(),
            syncPriority: Math.min((airport.syncPriority ?? 100) + 50, 1000),
            nextPoiSyncAt: chooseNextPoiSyncAt({ desiredCycleDays: 365 }),
          },
        });
      }
      continue;
    }

    if (!dryRun) {
      await prisma.airport.update({
        where: { id: airport.id },
        data: {
          lastPoiSyncAt: new Date(),
          nextPoiSyncAt: chooseNextPoiSyncAt({ desiredCycleDays: 90 }),
        },
      });
    }
  }

  if (failed > 0) {
    console.error(`${failed} airport(s) failed due to Places API errors.`);
    process.exitCode = 1;
  }
} finally {
  await prisma.$disconnect();
}
