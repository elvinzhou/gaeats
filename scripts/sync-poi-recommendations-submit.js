// Queue a Gemini batch that asks, per due airport, what restaurants and
// attractions pilots actually recommend (grounded web search). The collect
// step (sync-poi-recommendations-collect.js) matches results against known
// POIs and only falls back to the Places API for names it can't match.
// Mirrors the transient parking pipeline's submit/collect/webhook shape.
import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import { createScriptPrisma } from "./lib/db.js";
import { listAirportsForPoiSync } from "./lib/postgis.js";
import { buildRecommendationPrompt } from "./lib/poi-recommendations.js";
import { filterDueAirports } from "./lib/sync-utils.js";

const args = new Set(process.argv.slice(2));

if (args.has("--help")) {
  console.log(
    "Usage: node scripts/sync-poi-recommendations-submit.js [--airport=KPAO] [--limit=25] [--dry-run] [--force]"
  );
  console.log("");
  console.log("  --airport=CODE  Submit a single airport (bypasses the due filter)");
  console.log("  --limit=N       Max airports per batch (default: 25)");
  console.log("  --dry-run       Print what would be submitted, do not call Gemini or modify DB");
  console.log("  --force         Submit even if a pending POI job already exists");
  process.exit(0);
}

const airportFilter = [...args]
  .find((a) => a.startsWith("--airport="))
  ?.replace("--airport=", "")
  .toUpperCase();
const limit = parseInt(
  [...args].find((a) => a.startsWith("--limit="))?.replace("--limit=", "") ?? "25",
  10
);
const dryRun = args.has("--dry-run");
const force = args.has("--force");

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is required");

const GEMINI_MODEL = "gemini-2.5-flash-lite";
const JOB_KIND = "POI";

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
const prisma = createScriptPrisma();

try {
  if (!force) {
    const pending = await prisma.transientSyncJob.findFirst({
      where: { status: "PENDING", kind: JOB_KIND },
      orderBy: { createdAt: "desc" },
    });
    if (pending) {
      console.log(
        `Pending POI job already exists: ${pending.geminiJobName} (id=${pending.id}, created ${pending.createdAt.toISOString()})`
      );
      console.log(
        "Run sync-poi-recommendations-collect.js to collect results, or pass --force to submit a new batch."
      );
      process.exit(0);
    }
  }

  const airports = await listAirportsForPoiSync(prisma, airportFilter);
  const dueAirports = airportFilter ? airports : filterDueAirports(airports, { limit });

  if (dueAirports.length === 0) {
    console.log("No airports due for POI recommendations sync.");
    process.exit(0);
  }

  console.log(`Preparing POI recommendations batch for ${dueAirports.length} airport(s)`);

  const requests = dueAirports.map((airport) => ({
    contents: [{ role: "user", parts: [{ text: buildRecommendationPrompt(airport) }] }],
    config: {
      tools: [{ googleSearch: {} }],
      temperature: 0.1,
      maxOutputTokens: 1024,
    },
    metadata: { key: airport.code },
  }));

  if (dryRun) {
    console.log(`[dry-run] would submit batch of ${requests.length} requests`);
    console.log(`  Sample prompt: ${requests[0].contents[0].parts[0].text.slice(0, 160)}...`);
    process.exit(0);
  }

  const displayName = `poi-recs-${new Date().toISOString().slice(0, 10)}-${Date.now()}`;
  console.log(`Submitting batch "${displayName}"...`);
  const batchJob = await ai.batches.create({
    model: GEMINI_MODEL,
    src: { inlinedRequests: requests },
    config: { displayName },
  });
  if (!batchJob.name) {
    throw new Error(`Gemini batch response has no name: ${JSON.stringify(batchJob).slice(0, 200)}`);
  }

  // Everything collect needs to process results without re-querying airports.
  const airportsJson = JSON.stringify(
    dueAirports.map((a) => ({
      id: Number(a.id),
      code: a.code,
      name: a.name ?? null,
      city: a.city,
      state: a.state ?? null,
      syncPriority: a.syncPriority ?? null,
      latitude: Number(a.latitude),
      longitude: Number(a.longitude),
      rampLatitude: a.rampLatitude != null ? Number(a.rampLatitude) : null,
      rampLongitude: a.rampLongitude != null ? Number(a.rampLongitude) : null,
    }))
  );

  const job = await prisma.transientSyncJob.create({
    data: {
      geminiJobName: batchJob.name,
      kind: JOB_KIND,
      status: "PENDING",
      airportsJson,
    },
  });

  console.log(`Batch submitted: ${batchJob.name}`);
  console.log(
    `Job saved (id=${job.id}). The Gemini webhook dispatches the collect workflow when the batch finishes (target: 24h).`
  );
} finally {
  await prisma.$disconnect();
}
