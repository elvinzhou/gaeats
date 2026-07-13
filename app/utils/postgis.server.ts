import type { AppPrismaClient } from "~/utils/db.server";

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface PoiWithDistance {
  id: number;
  externalSourceId: string | null;
  type: "RESTAURANT" | "ATTRACTION";
  name: string;
  category: string | null;
  subcategory: string | null;
  description: string | null;
  cuisine: string | null;
  externalRating: number | null;
  pilotRating: number | null;
  address: string;
  city: string;
  state: string | null;
  country: string;
  latitude: number;
  longitude: number;
  distance: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface AirportWithDistance {
  id: number;
  code: string;
  facilityType: string | null;
  ownershipType: string | null;
  airportUse: string | null;
  elevation: number | null;
  name: string;
  city: string;
  state: string | null;
  country: string;
  latitude: number;
  longitude: number;
  rampLatitude: number | null;
  rampLongitude: number | null;
  distance: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface AirportCoordinates {
  latitude: number;
  longitude: number;
}

export interface AirportDetailRow {
  id: number;
  code: string;
  facilityType: string | null;
  ownershipType: string | null;
  airportUse: string | null;
  elevation: number | null;
  siteNumber: string | null;
  faaRegionCode: string | null;
  stateName: string | null;
  countyName: string | null;
  countyState: string | null;
  ownerName: string | null;
  ownerPhone: string | null;
  managerName: string | null;
  managerPhone: string | null;
  magVariation: string | null;
  magVariationYear: string | null;
  trafficPatternAltitude: number | null;
  sectionalChart: string | null;
  distanceFromCity: number | null;
  directionFromCity: string | null;
  acreage: number | null;
  artccBoundaryId: string | null;
  artccResponsibleId: string | null;
  notamFacility: string | null;
  notamDService: string | null;
  activationDate: string | null;
  airportStatus: string | null;
  arffCertification: string | null;
  npiasAgreements: string | null;
  airspaceAnalysis: string | null;
  customsEntry: string | null;
  customsLanding: string | null;
  jointUse: string | null;
  militaryRights: string | null;
  fuelTypes: string | null;
  airframeRepair: string | null;
  engineRepair: string | null;
  bottledOxygen: string | null;
  bulkOxygen: string | null;
  lightingSchedule: string | null;
  beaconSchedule: string | null;
  controlTower: string | null;
  unicomFrequency: string | null;
  ctafFrequency: string | null;
  segmentedCircle: string | null;
  beaconColor: string | null;
  landingFee: string | null;
  singleEngineCount: number | null;
  multiEngineCount: number | null;
  jetEngineCount: number | null;
  helicopterCount: number | null;
  gliderCount: number | null;
  militaryCount: number | null;
  ultralightCount: number | null;
  annualCommercialOps: number | null;
  annualCommuterOps: number | null;
  annualAirTaxiOps: number | null;
  annualGaLocalOps: number | null;
  annualGaItinerantOps: number | null;
  annualMilitaryOps: number | null;
  annualOpsDate: string | null;
  contractFuel: string | null;
  storageFacilities: string | null;
  otherServices: string | null;
  windIndicator: string | null;
  minOperationalNetwork: string | null;
  name: string;
  city: string;
  state: string | null;
  country: string;
  fboName: string | null;
  fboPhone: string | null;
  fboWebsite: string | null;
  notes: string | null;
  transientParkingNotes: string | null;
  transientParkingConfidence: string | null;
  transientParkingSource: string | null;
  transientParkingLastSyncAt: Date | string | null;
  latitude: number;
  longitude: number;
  rampLatitude: number | null;
  rampLongitude: number | null;
}

export interface DueAirportRow {
  id: number;
  code: string;
  city: string;
  state: string | null;
  nextPoiSyncAt: Date | string | null;
  syncPriority: number;
  regionPriority: number;
  latitude: number;
  longitude: number;
  rampLatitude: number | null;
  rampLongitude: number | null;
}

export interface PoiWithTravelTimes extends PoiWithDistance {
  walkingMinutes: number | null;
  bikingMinutes: number | null;
  transitMinutes: number | null;
  drivingMinutes: number | null;
  preferredMode: string | null;
  needsRideshare: boolean | null;
  needsCrewCar: boolean | null;
  pilotRecommended: boolean | null;
  recommendationNote: string | null;
}

export interface AccessiblePoi {
  id: number;
  name: string;
  type: string;
  category: string | null;
  subcategory: string | null;
  cuisine: string | null;
  externalRating: number | null;
  address: string;
  city: string;
  state: string | null;
  latitude: number;
  longitude: number;
  distance: number;
  walkingMinutes: number | null;
  bikingMinutes: number | null;
  transitMinutes: number | null;
  preferredMode: string | null;
  airportId: number;
}

export async function findAccessiblePoisNearbyQuery(
  prisma: AppPrismaClient,
  point: GeoPoint,
  radiusKm: number,
  minRating: number,
  maxMinutes: number,
  limit: number
): Promise<AccessiblePoi[]> {
  const radiusMeters = radiusKm * 1000;

  // DISTINCT ON p.id picks the closest airport link for each POI.
  // The outer ORDER BY then sorts the deduplicated set by rating DESC, distance ASC.
  const rows = await prisma.$queryRaw<AccessiblePoi[]>`
    SELECT *
    FROM (
      SELECT DISTINCT ON (p.id)
        p.id,
        p.name,
        p.type,
        p.category,
        p.subcategory,
        p.cuisine,
        p."externalRating",
        p.address,
        p.city,
        p.state,
        ST_Y(p.location::geometry) AS latitude,
        ST_X(p.location::geometry) AS longitude,
        ST_DistanceSphere(
          p.location::geometry,
          ST_MakePoint(${point.longitude}, ${point.latitude})
        ) AS distance,
        ap."walkingMinutes",
        ap."bikingMinutes",
        ap."transitMinutes",
        ap."preferredMode",
        ap."airportId"
      FROM "pois" p
      INNER JOIN "airport_pois" ap ON ap."poiId" = p.id
      WHERE p.active = true
        AND p.type = 'RESTAURANT'
        AND (
          -- Has confirmed walking/biking/transit route within time limit
          (ap."preferredMode" IN ('WALKING', 'BIKING', 'TRANSIT')
            AND CASE ap."preferredMode"
                  WHEN 'WALKING' THEN COALESCE(ap."walkingMinutes", 999)
                  WHEN 'BIKING'  THEN COALESCE(ap."bikingMinutes",  999)
                  WHEN 'TRANSIT' THEN COALESCE(ap."transitMinutes", 999)
                  ELSE 999
                END <= ${maxMinutes})
          -- OR: reachability not yet computed but very close to an airport (< 1 km)
          OR (ap."preferredMode" IS NULL AND COALESCE(ap."straightLineDistanceMeters", 9999) <= 1000)
        )
        AND COALESCE(p."externalRating", 0) >= ${minRating}
        AND ST_DistanceSphere(
          p.location::geometry,
          ST_MakePoint(${point.longitude}, ${point.latitude})
        ) <= ${radiusMeters}
      ORDER BY p.id, ST_DistanceSphere(
        p.location::geometry,
        ST_MakePoint(${point.longitude}, ${point.latitude})
      ) ASC
    ) sub
    ORDER BY "externalRating" DESC NULLS LAST, distance ASC
    LIMIT ${limit}
  `;

  return rows;
}

export async function findPoisNearbyQuery(
  prisma: AppPrismaClient,
  point: GeoPoint,
  type: "RESTAURANT" | "ATTRACTION",
  radiusKm: number,
  minRating: number,
  limit: number
) {
  const radiusMeters = radiusKm * 1000;

  return prisma.$queryRaw<PoiWithDistance[]>`
    SELECT
      id,
      "externalSourceId",
      type,
      name,
      category,
      subcategory,
      description,
      cuisine,
      "externalRating",
      "pilotRating",
      address,
      city,
      state,
      country,
      ST_Y(location::geometry) as latitude,
      ST_X(location::geometry) as longitude,
      ST_DistanceSphere(
        location::geometry,
        ST_MakePoint(${point.longitude}, ${point.latitude})
      ) as distance,
      "createdAt",
      "updatedAt"
    FROM "pois"
    WHERE type = ${type}
      AND active = true
      AND COALESCE("externalRating", 0) >= ${minRating}
      AND ST_DistanceSphere(
        location::geometry,
        ST_MakePoint(${point.longitude}, ${point.latitude})
      ) <= ${radiusMeters}
    ORDER BY distance ASC
    LIMIT ${limit}
  `;
}

export async function findPoisNearAirportQuery(
  prisma: AppPrismaClient,
  airportId: number,
  airportLocation: GeoPoint,
  type: "RESTAURANT" | "ATTRACTION",
  radiusKm: number,
  minRating: number,
  limit: number
) {
  const radiusMeters = radiusKm * 1000;

  return prisma.$queryRaw<PoiWithTravelTimes[]>`
    SELECT
      p.id,
      p."externalSourceId",
      p.type,
      p.name,
      p.category,
      p.subcategory,
      p.description,
      p.cuisine,
      p."externalRating",
      p."pilotRating",
      p.address,
      p.city,
      p.state,
      p.country,
      ST_Y(p.location::geometry) as latitude,
      ST_X(p.location::geometry) as longitude,
      ST_DistanceSphere(
        p.location::geometry,
        ST_MakePoint(${airportLocation.longitude}, ${airportLocation.latitude})
      ) as distance,
      ap."walkingMinutes",
      ap."bikingMinutes",
      ap."transitMinutes",
      ap."drivingMinutes",
      ap."preferredMode",
      ap."needsRideshare",
      ap."needsCrewCar",
      ap."pilotRecommended",
      ap."recommendationNote",
      p."createdAt",
      p."updatedAt"
    FROM "pois" p
    LEFT JOIN "airport_pois" ap ON ap."poiId" = p.id AND ap."airportId" = ${airportId}
    WHERE p.type = ${type}
      AND p.active = true
      AND COALESCE(p."externalRating", 0) >= ${minRating}
      AND ST_DistanceSphere(
        p.location::geometry,
        ST_MakePoint(${airportLocation.longitude}, ${airportLocation.latitude})
      ) <= ${radiusMeters}
    ORDER BY
      COALESCE(ap."pilotRecommended", false) DESC,
      COALESCE(p."externalRating", 0) * LOG(COALESCE(p."externalReviewCount"::float, 0) + 1) DESC,
      COALESCE(p."externalRating", 0) DESC,
      distance ASC
    LIMIT ${limit}
  `;
}

export async function findAirportsNearbyQuery(
  prisma: AppPrismaClient,
  point: GeoPoint,
  radiusKm: number,
  limit: number
) {
  const radiusMeters = radiusKm * 1000;

  return prisma.$queryRaw<AirportWithDistance[]>`
    SELECT
      id,
      code,
      "facilityType",
      "ownershipType",
      "airportUse",
      "elevation",
      name,
      city,
      state,
      country,
      ST_Y(location::geometry) as latitude,
      ST_X(location::geometry) as longitude,
      "rampLatitude",
      "rampLongitude",
      ST_DistanceSphere(
        location::geometry,
        ST_MakePoint(${point.longitude}, ${point.latitude})
      ) as distance,
      "createdAt",
      "updatedAt"
    FROM "airports"
    WHERE ST_DistanceSphere(
      location::geometry,
      ST_MakePoint(${point.longitude}, ${point.latitude})
    ) <= ${radiusMeters}
    ORDER BY distance ASC
    LIMIT ${limit}
  `;
}

export interface AirportMapRow {
  id: number;
  code: string;
  facilityType: string | null;
  ownershipType: string | null;
  airportUse: string | null;
  elevation: number | null;
  name: string;
  city: string;
  state: string | null;
  latitude: number;
  longitude: number;
  rampLatitude: number | null;
  rampLongitude: number | null;
}

/**
 * Returns all airports in the database ordered by importance (syncPriority).
 * Used to populate the default map view.
 */
export async function listAllAirports(prisma: AppPrismaClient, limit = 2000) {
  return prisma.$queryRaw<AirportMapRow[]>`
    SELECT
      id,
      code,
      "facilityType",
      "ownershipType",
      "airportUse",
      "elevation",
      name,
      city,
      state,
      ST_Y(location::geometry) AS latitude,
      ST_X(location::geometry) AS longitude,
      "rampLatitude",
      "rampLongitude"
    FROM "airports"
    ORDER BY "syncPriority" ASC, id ASC
    LIMIT ${limit}
  `;
}

export async function getAirportCoordinatesByCode(
  prisma: AppPrismaClient,
  airportCode: string
) {
  const airports = await prisma.$queryRaw<AirportCoordinates[]>`
    SELECT
      ST_Y(location::geometry) as latitude,
      ST_X(location::geometry) as longitude
    FROM "airports"
    WHERE UPPER(code) = UPPER(${airportCode})
    LIMIT 1
  `;

  return airports[0] ?? null;
}

export async function getAirportDetailByCode(
  prisma: AppPrismaClient,
  airportCode: string
) {
  const airports = await prisma.$queryRaw<AirportDetailRow[]>`
    SELECT
      id,
      code,
      "facilityType",
      "ownershipType",
      "airportUse",
      "elevation",
      "siteNumber",
      "faaRegionCode",
      "stateName",
      "countyName",
      "countyState",
      "ownerName",
      "ownerPhone",
      "managerName",
      "managerPhone",
      "magVariation",
      "magVariationYear",
      "trafficPatternAltitude",
      "sectionalChart",
      "distanceFromCity",
      "directionFromCity",
      "acreage",
      "artccBoundaryId",
      "artccResponsibleId",
      "notamFacility",
      "notamDService",
      "activationDate",
      "airportStatus",
      "arffCertification",
      "npiasAgreements",
      "airspaceAnalysis",
      "customsEntry",
      "customsLanding",
      "jointUse",
      "militaryRights",
      "fuelTypes",
      "airframeRepair",
      "engineRepair",
      "bottledOxygen",
      "bulkOxygen",
      "lightingSchedule",
      "beaconSchedule",
      "controlTower",
      "unicomFrequency",
      "ctafFrequency",
      "segmentedCircle",
      "beaconColor",
      "landingFee",
      "singleEngineCount",
      "multiEngineCount",
      "jetEngineCount",
      "helicopterCount",
      "gliderCount",
      "militaryCount",
      "ultralightCount",
      "annualCommercialOps",
      "annualCommuterOps",
      "annualAirTaxiOps",
      "annualGaLocalOps",
      "annualGaItinerantOps",
      "annualMilitaryOps",
      "annualOpsDate",
      "contractFuel",
      "storageFacilities",
      "otherServices",
      "windIndicator",
      "minOperationalNetwork",
      name,
      city,
      state,
      country,
      "fboName",
      "fboPhone",
      "fboWebsite",
      notes,
      "transientParkingNotes",
      "transientParkingConfidence",
      "transientParkingSource",
      "transientParkingLastSyncAt",
      ST_Y(location::geometry) as latitude,
      ST_X(location::geometry) as longitude,
      "rampLatitude",
      "rampLongitude"
    FROM "airports"
    WHERE UPPER(code) = UPPER(${airportCode})
    LIMIT 1
  `;

  return airports[0] ?? null;
}

export async function getAirportSummaryByCode(
  prisma: AppPrismaClient,
  airportCode: string
) {
  const airports = await prisma.$queryRaw<AirportWithDistance[]>`
    SELECT
      id,
      code,
      "facilityType",
      name,
      city,
      state,
      country,
      ST_Y(location::geometry) as latitude,
      ST_X(location::geometry) as longitude,
      0::double precision as distance,
      "createdAt",
      "updatedAt"
    FROM "airports"
    WHERE UPPER(code) = UPPER(${airportCode})
    LIMIT 1
  `;

  return airports[0] ?? null;
}

export async function createPoiWithLocationQuery(
  prisma: AppPrismaClient,
  data: {
    source: "GOOGLE_MAPS" | "YELP" | "MANUAL" | "CLAIMED_LISTING" | "IMPORT";
    externalSourceId?: string;
    type: "RESTAURANT" | "ATTRACTION";
    name: string;
    category?: string;
    subcategory?: string;
    description?: string;
    cuisine?: string;
    externalRating?: number;
    address: string;
    city: string;
    state?: string;
    country: string;
    latitude: number;
    longitude: number;
  }
) {
  const point = `POINT(${data.longitude} ${data.latitude})`;

  await prisma.$queryRaw`
    INSERT INTO "pois" (
      source,
      "externalSourceId",
      type,
      name,
      category,
      subcategory,
      description,
      cuisine,
      "externalRating",
      address,
      city,
      state,
      country,
      active,
      location,
      "createdAt",
      "updatedAt"
    )
    VALUES (
      ${data.source}::"ExternalSource",
      ${data.externalSourceId || null},
      ${data.type}::"PoiType",
      ${data.name},
      ${data.category || null},
      ${data.subcategory || null},
      ${data.description || null},
      ${data.cuisine || null},
      ${data.externalRating ?? null},
      ${data.address},
      ${data.city},
      ${data.state || null},
      ${data.country},
      true,
      ST_GeomFromText(${point}, 4326),
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    )
  `;
}

export async function createAirportWithLocationQuery(
  prisma: AppPrismaClient,
  data: {
    code: string;
    name: string;
    city: string;
    state?: string;
    country: string;
    latitude: number;
    longitude: number;
  }
) {
  const point = `POINT(${data.longitude} ${data.latitude})`;

  await prisma.$queryRaw`
    INSERT INTO "airports" (
      code,
      name,
      city,
      state,
      country,
      location,
      "createdAt",
      "updatedAt"
    )
    VALUES (
      ${data.code},
      ${data.name},
      ${data.city},
      ${data.state || null},
      ${data.country},
      ST_GeomFromText(${point}, 4326),
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    )
  `;
}

export async function getAirportForPoiSync(prisma: AppPrismaClient, airportId: number) {
  const rows = await prisma.$queryRaw<DueAirportRow[]>`
    SELECT
      id,
      code,
      city,
      state,
      "nextPoiSyncAt",
      "syncPriority",
      ST_Y(location::geometry) AS latitude,
      ST_X(location::geometry) AS longitude,
      "rampLatitude",
      "rampLongitude",
      0 AS "regionPriority"
    FROM "airports"
    WHERE id = ${airportId}
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export async function listAirportsForPoiSync(
  prisma: AppPrismaClient,
  airportCode?: string
) {
  if (airportCode) {
    return prisma.$queryRaw<DueAirportRow[]>`
      SELECT
        id,
        code,
        city,
        state,
        "nextPoiSyncAt",
        "syncPriority",
        ST_Y(location::geometry) as latitude,
        ST_X(location::geometry) as longitude,
        "rampLatitude",
        "rampLongitude"
      FROM "airports"
      WHERE UPPER(code) = UPPER(${airportCode})
    `;
  }

  // Prioritize NorCal (Bay Area) first, then West Coast states (CA, OR, WA)
  // This helps with the initial launch strategy focused on the West Coast.
  // Only sync standard airports — heliports, seaplane bases, gliderports, etc.
  // have no nearby restaurants worth indexing.
  return prisma.$queryRaw<DueAirportRow[]>`
    SELECT
      id,
      code,
      city,
      state,
      "nextPoiSyncAt",
      "syncPriority",
      ST_Y(location::geometry) as latitude,
      ST_X(location::geometry) as longitude,
      "rampLatitude",
      "rampLongitude",
      CASE
        WHEN state = 'CA' AND ST_Y(location::geometry) BETWEEN 36.5 AND 39.0 AND ST_X(location::geometry) BETWEEN -123.5 AND -121.0 THEN 1 -- NorCal/Bay Area
        WHEN state IN ('CA', 'OR', 'WA') THEN 2 -- West Coast
        ELSE 3
      END as "regionPriority"
    FROM "airports"
    WHERE "facilityType" = 'AIRPORT' OR "facilityType" IS NULL
    ORDER BY "regionPriority" ASC, "syncPriority" ASC
  `;
}

export async function upsertGooglePoiWithLocation(
  prisma: AppPrismaClient,
  data: {
    externalSourceId: string;
    requestedType: "RESTAURANT" | "ATTRACTION";
    name: string;
    category: string | null;
    subcategory: string | null;
    cuisine: string | null;
    description: string | null;
    address: string;
    city: string;
    state: string | null;
    priceLevel: number | null;
    externalRating: number | null;
    externalReviewCount: number | null;
    url: string | null;
    phone: string | null;
    hoursJson: string;
    latitude: number;
    longitude: number;
  }
) {
  const point = `POINT(${data.longitude} ${data.latitude})`;

  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    INSERT INTO "pois" (
      source,
      "externalSourceId",
      type,
      name,
      category,
      subcategory,
      cuisine,
      description,
      address,
      city,
      state,
      country,
      "priceLevel",
      "externalRating",
      "externalReviewCount",
      url,
      phone,
      "hoursJson",
      active,
      "lastSyncedAt",
      location,
      "createdAt",
      "updatedAt"
    )
    VALUES (
      'GOOGLE_MAPS'::"ExternalSource",
      ${data.externalSourceId},
      ${data.requestedType}::"PoiType",
      ${data.name},
      ${data.category},
      ${data.subcategory},
      ${data.cuisine},
      ${data.description},
      ${data.address},
      ${data.city},
      ${data.state},
      'US',
      ${data.priceLevel},
      ${data.externalRating},
      ${data.externalReviewCount},
      ${data.url},
      ${data.phone},
      CAST(${data.hoursJson} AS JSONB),
      true,
      CURRENT_TIMESTAMP,
      ST_GeomFromText(${point}, 4326),
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    )
    ON CONFLICT (source, "externalSourceId") DO UPDATE SET
      type = EXCLUDED.type,
      name = EXCLUDED.name,
      category = EXCLUDED.category,
      subcategory = EXCLUDED.subcategory,
      cuisine = EXCLUDED.cuisine,
      description = EXCLUDED.description,
      address = EXCLUDED.address,
      city = EXCLUDED.city,
      state = EXCLUDED.state,
      country = EXCLUDED.country,
      "priceLevel" = EXCLUDED."priceLevel",
      "externalRating" = EXCLUDED."externalRating",
      "externalReviewCount" = EXCLUDED."externalReviewCount",
      url = EXCLUDED.url,
      phone = EXCLUDED.phone,
      "hoursJson" = EXCLUDED."hoursJson",
      active = true,
      "lastSyncedAt" = CURRENT_TIMESTAMP,
      location = EXCLUDED.location,
      "updatedAt" = CURRENT_TIMESTAMP
    RETURNING id
  `;

  return rows[0]?.id ?? null;
}

export async function upsertFaaAirportWithLocation(
  prisma: AppPrismaClient,
  airport: {
    code: string;
    faaCode: string | null;
    icaoCode: string | null;
    facilityType: string | null;
    ownershipType: string | null;
    airportUse: string | null;
    elevation: number | null;
    siteNumber: string | null;
    faaRegionCode: string | null;
    stateName: string | null;
    countyName: string | null;
    countyState: string | null;
    ownerName: string | null;
    ownerPhone: string | null;
    managerName: string | null;
    managerPhone: string | null;
    magVariation: string | null;
    magVariationYear: string | null;
    trafficPatternAltitude: number | null;
    sectionalChart: string | null;
    distanceFromCity: number | null;
    directionFromCity: string | null;
    acreage: number | null;
    artccBoundaryId: string | null;
    artccResponsibleId: string | null;
    notamFacility: string | null;
    notamDService: string | null;
    activationDate: string | null;
    airportStatus: string | null;
    arffCertification: string | null;
    npiasAgreements: string | null;
    airspaceAnalysis: string | null;
    customsEntry: string | null;
    customsLanding: string | null;
    jointUse: string | null;
    militaryRights: string | null;
    fuelTypes: string | null;
    airframeRepair: string | null;
    engineRepair: string | null;
    bottledOxygen: string | null;
    bulkOxygen: string | null;
    lightingSchedule: string | null;
    beaconSchedule: string | null;
    controlTower: string | null;
    unicomFrequency: string | null;
    ctafFrequency: string | null;
    segmentedCircle: string | null;
    beaconColor: string | null;
    landingFee: string | null;
    singleEngineCount: number | null;
    multiEngineCount: number | null;
    jetEngineCount: number | null;
    helicopterCount: number | null;
    gliderCount: number | null;
    militaryCount: number | null;
    ultralightCount: number | null;
    annualCommercialOps: number | null;
    annualCommuterOps: number | null;
    annualAirTaxiOps: number | null;
    annualGaLocalOps: number | null;
    annualGaItinerantOps: number | null;
    annualMilitaryOps: number | null;
    annualOpsDate: string | null;
    contractFuel: string | null;
    storageFacilities: string | null;
    otherServices: string | null;
    windIndicator: string | null;
    minOperationalNetwork: string | null;
    name: string;
    city: string;
    state: string | null;
    country: string;
    sourceDataset: string | null;
    sourceRecordUpdatedAt: Date | null;
    latitude: number;
    longitude: number;
  },
  syncPriority: number
) {
  const point = `POINT(${airport.longitude} ${airport.latitude})`;

  await prisma.$executeRaw`
    INSERT INTO "airports" (
      code,
      "faaCode",
      "icaoCode",
      "facilityType",
      "ownershipType",
      "airportUse",
      "elevation",
      "siteNumber",
      "faaRegionCode",
      "stateName",
      "countyName",
      "countyState",
      "ownerName",
      "ownerPhone",
      "managerName",
      "managerPhone",
      "magVariation",
      "magVariationYear",
      "trafficPatternAltitude",
      "sectionalChart",
      "distanceFromCity",
      "directionFromCity",
      "acreage",
      "artccBoundaryId",
      "artccResponsibleId",
      "notamFacility",
      "notamDService",
      "activationDate",
      "airportStatus",
      "arffCertification",
      "npiasAgreements",
      "airspaceAnalysis",
      "customsEntry",
      "customsLanding",
      "jointUse",
      "militaryRights",
      "fuelTypes",
      "airframeRepair",
      "engineRepair",
      "bottledOxygen",
      "bulkOxygen",
      "lightingSchedule",
      "beaconSchedule",
      "controlTower",
      "unicomFrequency",
      "ctafFrequency",
      "segmentedCircle",
      "beaconColor",
      "landingFee",
      "singleEngineCount",
      "multiEngineCount",
      "jetEngineCount",
      "helicopterCount",
      "gliderCount",
      "militaryCount",
      "ultralightCount",
      "annualCommercialOps",
      "annualCommuterOps",
      "annualAirTaxiOps",
      "annualGaLocalOps",
      "annualGaItinerantOps",
      "annualMilitaryOps",
      "annualOpsDate",
      "contractFuel",
      "storageFacilities",
      "otherServices",
      "windIndicator",
      "minOperationalNetwork",
      source,
      "sourceDataset",
      "sourceRecordUpdatedAt",
      "sourceRefreshedAt",
      name,
      city,
      state,
      country,
      "nextPoiSyncAt",
      "syncPriority",
      location,
      "createdAt",
      "updatedAt"
    )
    VALUES (
      ${airport.code},
      ${airport.faaCode},
      ${airport.icaoCode},
      ${airport.facilityType},
      ${airport.ownershipType},
      ${airport.airportUse},
      ${airport.elevation},
      ${airport.siteNumber},
      ${airport.faaRegionCode},
      ${airport.stateName},
      ${airport.countyName},
      ${airport.countyState},
      ${airport.ownerName},
      ${airport.ownerPhone},
      ${airport.managerName},
      ${airport.managerPhone},
      ${airport.magVariation},
      ${airport.magVariationYear},
      ${airport.trafficPatternAltitude},
      ${airport.sectionalChart},
      ${airport.distanceFromCity},
      ${airport.directionFromCity},
      ${airport.acreage},
      ${airport.artccBoundaryId},
      ${airport.artccResponsibleId},
      ${airport.notamFacility},
      ${airport.notamDService},
      ${airport.activationDate},
      ${airport.airportStatus},
      ${airport.arffCertification},
      ${airport.npiasAgreements},
      ${airport.airspaceAnalysis},
      ${airport.customsEntry},
      ${airport.customsLanding},
      ${airport.jointUse},
      ${airport.militaryRights},
      ${airport.fuelTypes},
      ${airport.airframeRepair},
      ${airport.engineRepair},
      ${airport.bottledOxygen},
      ${airport.bulkOxygen},
      ${airport.lightingSchedule},
      ${airport.beaconSchedule},
      ${airport.controlTower},
      ${airport.unicomFrequency},
      ${airport.ctafFrequency},
      ${airport.segmentedCircle},
      ${airport.beaconColor},
      ${airport.landingFee},
      ${airport.singleEngineCount},
      ${airport.multiEngineCount},
      ${airport.jetEngineCount},
      ${airport.helicopterCount},
      ${airport.gliderCount},
      ${airport.militaryCount},
      ${airport.ultralightCount},
      ${airport.annualCommercialOps},
      ${airport.annualCommuterOps},
      ${airport.annualAirTaxiOps},
      ${airport.annualGaLocalOps},
      ${airport.annualGaItinerantOps},
      ${airport.annualMilitaryOps},
      ${airport.annualOpsDate},
      ${airport.contractFuel},
      ${airport.storageFacilities},
      ${airport.otherServices},
      ${airport.windIndicator},
      ${airport.minOperationalNetwork},
      'FAA'::"AirportSource",
      ${airport.sourceDataset},
      ${airport.sourceRecordUpdatedAt},
      CURRENT_TIMESTAMP,
      ${airport.name},
      ${airport.city},
      ${airport.state},
      ${airport.country},
      CURRENT_TIMESTAMP,
      ${syncPriority},
      ST_GeomFromText(${point}, 4326),
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    )
    ON CONFLICT (code) DO UPDATE SET
      "faaCode" = EXCLUDED."faaCode",
      "icaoCode" = EXCLUDED."icaoCode",
      "facilityType" = EXCLUDED."facilityType",
      "ownershipType" = EXCLUDED."ownershipType",
      "airportUse" = EXCLUDED."airportUse",
      "elevation" = EXCLUDED."elevation",
      "siteNumber" = EXCLUDED."siteNumber",
      "faaRegionCode" = EXCLUDED."faaRegionCode",
      "stateName" = EXCLUDED."stateName",
      "countyName" = EXCLUDED."countyName",
      "countyState" = EXCLUDED."countyState",
      "ownerName" = EXCLUDED."ownerName",
      "ownerPhone" = EXCLUDED."ownerPhone",
      "managerName" = EXCLUDED."managerName",
      "managerPhone" = EXCLUDED."managerPhone",
      "magVariation" = EXCLUDED."magVariation",
      "magVariationYear" = EXCLUDED."magVariationYear",
      "trafficPatternAltitude" = EXCLUDED."trafficPatternAltitude",
      "sectionalChart" = EXCLUDED."sectionalChart",
      "distanceFromCity" = EXCLUDED."distanceFromCity",
      "directionFromCity" = EXCLUDED."directionFromCity",
      "acreage" = EXCLUDED."acreage",
      "artccBoundaryId" = EXCLUDED."artccBoundaryId",
      "artccResponsibleId" = EXCLUDED."artccResponsibleId",
      "notamFacility" = EXCLUDED."notamFacility",
      "notamDService" = EXCLUDED."notamDService",
      "activationDate" = EXCLUDED."activationDate",
      "airportStatus" = EXCLUDED."airportStatus",
      "arffCertification" = EXCLUDED."arffCertification",
      "npiasAgreements" = EXCLUDED."npiasAgreements",
      "airspaceAnalysis" = EXCLUDED."airspaceAnalysis",
      "customsEntry" = EXCLUDED."customsEntry",
      "customsLanding" = EXCLUDED."customsLanding",
      "jointUse" = EXCLUDED."jointUse",
      "militaryRights" = EXCLUDED."militaryRights",
      "fuelTypes" = EXCLUDED."fuelTypes",
      "airframeRepair" = EXCLUDED."airframeRepair",
      "engineRepair" = EXCLUDED."engineRepair",
      "bottledOxygen" = EXCLUDED."bottledOxygen",
      "bulkOxygen" = EXCLUDED."bulkOxygen",
      "lightingSchedule" = EXCLUDED."lightingSchedule",
      "beaconSchedule" = EXCLUDED."beaconSchedule",
      "controlTower" = EXCLUDED."controlTower",
      "unicomFrequency" = EXCLUDED."unicomFrequency",
      "ctafFrequency" = EXCLUDED."ctafFrequency",
      "segmentedCircle" = EXCLUDED."segmentedCircle",
      "beaconColor" = EXCLUDED."beaconColor",
      "landingFee" = EXCLUDED."landingFee",
      "singleEngineCount" = EXCLUDED."singleEngineCount",
      "multiEngineCount" = EXCLUDED."multiEngineCount",
      "jetEngineCount" = EXCLUDED."jetEngineCount",
      "helicopterCount" = EXCLUDED."helicopterCount",
      "gliderCount" = EXCLUDED."gliderCount",
      "militaryCount" = EXCLUDED."militaryCount",
      "ultralightCount" = EXCLUDED."ultralightCount",
      "annualCommercialOps" = EXCLUDED."annualCommercialOps",
      "annualCommuterOps" = EXCLUDED."annualCommuterOps",
      "annualAirTaxiOps" = EXCLUDED."annualAirTaxiOps",
      "annualGaLocalOps" = EXCLUDED."annualGaLocalOps",
      "annualGaItinerantOps" = EXCLUDED."annualGaItinerantOps",
      "annualMilitaryOps" = EXCLUDED."annualMilitaryOps",
      "annualOpsDate" = EXCLUDED."annualOpsDate",
      "contractFuel" = EXCLUDED."contractFuel",
      "storageFacilities" = EXCLUDED."storageFacilities",
      "otherServices" = EXCLUDED."otherServices",
      "windIndicator" = EXCLUDED."windIndicator",
      "minOperationalNetwork" = EXCLUDED."minOperationalNetwork",
      source = EXCLUDED.source,
      "sourceDataset" = EXCLUDED."sourceDataset",
      "sourceRecordUpdatedAt" = EXCLUDED."sourceRecordUpdatedAt",
      "sourceRefreshedAt" = CURRENT_TIMESTAMP,
      name = EXCLUDED.name,
      city = EXCLUDED.city,
      state = EXCLUDED.state,
      country = EXCLUDED.country,
      "nextPoiSyncAt" = COALESCE("airports"."nextPoiSyncAt", EXCLUDED."nextPoiSyncAt"),
      "syncPriority" = COALESCE("airports"."syncPriority", EXCLUDED."syncPriority"),
      location = EXCLUDED.location,
      "updatedAt" = CURRENT_TIMESTAMP
  `;
}
