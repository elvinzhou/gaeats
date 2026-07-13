// Shared Google Places / Distance Matrix plumbing for the POI pipelines:
// the Places-first sync (sync-google-pois.js) and the Gemini recommendations
// collect step (sync-poi-recommendations-collect.js), which falls back to
// these calls when a recommendation can't be matched to a known POI.
import { upsertGooglePoiWithLocation } from "./postgis.js";
import {
  calculateDistanceMeters,
  chooseTravelModes,
  derivePoiCategory,
  derivePoiSubcategory,
  needsTravelMetricsRefresh,
} from "./sync-utils.js";

export const PLACE_TYPE_MAP = {
  RESTAURANT: ["restaurant", "cafe", "bakery", "bar"],
  ATTRACTION: ["tourist_attraction", "museum", "art_gallery", "park"],
};

export const MAX_TRAVEL_TIME_POIS_PER_AIRPORT = 5;

const PLACE_FIELD_MASK =
  "places.id,places.displayName,places.location,places.formattedAddress,places.rating,places.userRatingCount,places.priceLevel,places.websiteUri,places.googleMapsUri,places.nationalPhoneNumber,places.regularOpeningHours,places.primaryType,places.types,places.editorialSummary";

// Travel times originate from the transient ramp/FBO when known — a more
// accurate departure point than the FAA airport reference point (ARP).
export function travelOriginFor(airport) {
  return airport.rampLatitude != null && airport.rampLongitude != null
    ? { latitude: Number(airport.rampLatitude), longitude: Number(airport.rampLongitude) }
    : { latitude: Number(airport.latitude), longitude: Number(airport.longitude) };
}

export async function fetchNearbyPlaces({ apiKey, center, radiusMeters, requestedType }) {
  const payload = await placesPost("places:searchNearby", apiKey, {
    includedTypes: PLACE_TYPE_MAP[requestedType],
    maxResultCount: 20,
    locationRestriction: {
      circle: {
        center: { latitude: center.latitude, longitude: center.longitude },
        radius: radiusMeters,
      },
    },
  });
  return payload.places ?? [];
}

/**
 * Resolve a free-text place name to a real Google Place near a point.
 * Returns the best match or null. Uses locationBias (not restriction) so an
 * attraction slightly beyond the radius still resolves — callers should
 * sanity-check the returned location's distance before trusting it.
 */
export async function searchPlaceByText({ apiKey, query, center, radiusMeters }) {
  const payload = await placesPost("places:searchText", apiKey, {
    textQuery: query,
    maxResultCount: 1,
    locationBias: {
      circle: {
        center: { latitude: center.latitude, longitude: center.longitude },
        radius: radiusMeters,
      },
    },
  });
  return payload.places?.[0] ?? null;
}

async function placesPost(endpoint, apiKey, body, attempt = 1) {
  const response = await fetch(`https://places.googleapis.com/v1/${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": PLACE_FIELD_MASK,
    },
    body: JSON.stringify(body),
  });

  // Retry on transient server errors and rate limits (up to 3 attempts)
  if ((response.status === 429 || response.status >= 500) && attempt < 3) {
    const delay = attempt * 2000;
    console.warn(`Places API ${response.status} — retrying in ${delay / 1000}s (attempt ${attempt}/3)`);
    await new Promise((r) => setTimeout(r, delay));
    return placesPost(endpoint, apiKey, body, attempt + 1);
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Google Places ${endpoint} failed: ${response.status} ${text}`);
  }

  return response.json();
}

/**
 * Upsert a POI from a Google Place payload and link it to the airport.
 * Recommendation fields are only written when provided, so a plain Places
 * refresh never clears a recommendation set by the Gemini pipeline.
 * Returns { poiId, airportPoi, distanceMeters, latitude, longitude } or null
 * when the place has no usable coordinates.
 */
export async function upsertPlaceForAirport({
  prisma,
  airport,
  place,
  requestedType,
  pilotRecommended,
  recommendationNote,
}) {
  const latitude = place.location?.latitude;
  const longitude = place.location?.longitude;

  if (typeof latitude !== "number" || typeof longitude !== "number") {
    return null;
  }

  const poiId = await upsertGooglePoiWithLocation(prisma, {
    externalSourceId: place.id,
    requestedType,
    name: place.displayName?.text ?? "Unnamed place",
    category: derivePoiCategory(place),
    subcategory: derivePoiSubcategory(place),
    cuisine: requestedType === "RESTAURANT" ? derivePoiCategory(place) : null,
    description: place.editorialSummary?.text ?? null,
    address: place.formattedAddress ?? "Unknown address",
    city: airport.city ?? "",
    state: airport.state ?? null,
    priceLevel: normalizePriceLevel(place.priceLevel),
    externalRating: place.rating ?? null,
    externalReviewCount: place.userRatingCount ?? null,
    url: place.websiteUri ?? place.googleMapsUri ?? null,
    phone: place.nationalPhoneNumber ?? null,
    hoursJson: JSON.stringify(place.regularOpeningHours ?? null),
    latitude,
    longitude,
  });

  if (!poiId) {
    return null;
  }

  const link = await linkPoiToAirport({
    prisma,
    airport,
    poiId,
    poiLatitude: latitude,
    poiLongitude: longitude,
    pilotRecommended,
    recommendationNote,
  });

  return { poiId, ...link, latitude, longitude };
}

/**
 * Upsert the airport-POI join row. Straight-line distance is always measured
 * from the ARP for consistency across airports with and without ramp data.
 */
export async function linkPoiToAirport({
  prisma,
  airport,
  poiId,
  poiLatitude,
  poiLongitude,
  pilotRecommended,
  recommendationNote,
}) {
  const distanceMeters = calculateDistanceMeters(
    { latitude: Number(airport.latitude), longitude: Number(airport.longitude) },
    { latitude: poiLatitude, longitude: poiLongitude }
  );

  const recommendationFields =
    pilotRecommended == null ? {} : { pilotRecommended, recommendationNote: recommendationNote ?? null };

  const airportPoi = await prisma.airportPoi.upsert({
    where: {
      airportId_poiId: {
        airportId: airport.id,
        poiId,
      },
    },
    update: {
      straightLineDistanceMeters: distanceMeters,
      updatedAt: new Date(),
      ...recommendationFields,
    },
    create: {
      airportId: airport.id,
      poiId,
      straightLineDistanceMeters: distanceMeters,
      ...recommendationFields,
    },
  });

  return { airportPoi, distanceMeters };
}

/**
 * One airport+type pass of the Places-first flow: Nearby Search, upsert the
 * top candidates by rating, and refresh travel metrics for the top few where
 * the stored metrics are missing or stale. Returns the number of places the
 * search found (0 means the caller should apply its zero-result backoff).
 */
export async function syncAirportPoisFromPlaces({
  prisma,
  apiKey,
  airport,
  requestedType,
  radiusMeters,
  dryRun,
}) {
  const places = await fetchNearbyPlaces({
    apiKey,
    center: { latitude: Number(airport.latitude), longitude: Number(airport.longitude) },
    radiusMeters,
    requestedType,
  });

  if (places.length === 0) {
    return 0;
  }

  const prioritisedPlaces = places
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
    .slice(0, 10);

  console.log(
    `${airport.code}: processing top ${prioritisedPlaces.length} ${requestedType.toLowerCase()} candidates`
  );

  const metricUpdatePromises = [];
  let linked = 0;

  for (const place of prioritisedPlaces) {
    if (dryRun) {
      console.log(`[dry-run] would upsert POI ${place.displayName?.text ?? place.id}`);
      continue;
    }

    const result = await upsertPlaceForAirport({ prisma, airport, place, requestedType });
    if (!result) {
      continue;
    }

    // Only calculate real travel times for the top few, and only when the
    // stored metrics are missing or stale — ramp-to-POI travel times are
    // effectively static, so re-buying them every sync is wasted spend.
    if (
      linked < MAX_TRAVEL_TIME_POIS_PER_AIRPORT &&
      needsTravelMetricsRefresh(result.airportPoi.lastCalculatedAt)
    ) {
      metricUpdatePromises.push(
        updateAirportPoiMetrics({
          prisma,
          apiKey,
          airportPoiId: result.airportPoi.id,
          origin: travelOriginFor(airport),
          destination: { latitude: result.latitude, longitude: result.longitude },
          straightLineDistanceMeters: result.distanceMeters,
        })
      );
    }
    linked++;
  }

  await Promise.all(metricUpdatePromises);
  return places.length;
}

export async function updateAirportPoiMetrics(options) {
  // Skip modes that can't win at this distance (see chooseTravelModes) —
  // each mode is a separately billed Distance Matrix element.
  const modes = chooseTravelModes(options.straightLineDistanceMeters);
  const metrics = {
    walkingMinutes: null,
    bikingMinutes: null,
    transitMinutes: null,
    drivingMinutes: null,
  };

  const results = await Promise.all(
    modes.map((mode) =>
      fetchDistanceMatrix({
        apiKey: options.apiKey,
        origin: options.origin,
        destination: options.destination,
        mode,
      })
    )
  );

  results.forEach((result, index) => {
    const mode = modes[index];
    if (result) {
      const minutes = Math.ceil(result.durationValue / 60);
      if (mode === "walking") metrics.walkingMinutes = minutes;
      if (mode === "bicycling") metrics.bikingMinutes = minutes;
      if (mode === "driving") metrics.drivingMinutes = minutes;
    }
  });

  // Basic reachability logic
  let preferredMode = null;
  let needsCrewCar = false;
  let needsRideshare = false;

  if (metrics.walkingMinutes && metrics.walkingMinutes <= 20) {
    preferredMode = "WALKING";
  } else if (metrics.bikingMinutes && metrics.bikingMinutes <= 15) {
    preferredMode = "BIKING";
  } else if (metrics.drivingMinutes) {
    preferredMode = "DRIVING";
    needsRideshare = true; // Default assumption for airport-to-POI
  }

  await options.prisma.airportPoi.update({
    where: { id: options.airportPoiId },
    data: {
      walkingMinutes: metrics.walkingMinutes,
      bikingMinutes: metrics.bikingMinutes,
      transitMinutes: metrics.transitMinutes,
      drivingMinutes: metrics.drivingMinutes,
      preferredMode,
      needsRideshare,
      needsCrewCar,
      lastCalculatedAt: new Date(),
    },
  });
}

// TODO: Google is deprecating the Distance Matrix API in favor of the Routes API
// (computeRouteMatrix endpoint). Migrate before the deprecation deadline to avoid breakage.
// Requires enabling "Routes API" in Cloud Console and updating the server key restrictions.
async function fetchDistanceMatrix(options) {
  const url = new URL("https://maps.googleapis.com/maps/api/distancematrix/json");
  url.searchParams.set("origins", `${options.origin.latitude},${options.origin.longitude}`);
  url.searchParams.set("destinations", `${options.destination.latitude},${options.destination.longitude}`);
  url.searchParams.set("mode", options.mode);
  url.searchParams.set("key", options.apiKey);

  try {
    const response = await fetch(url.toString());
    if (!response.ok) return null;

    const data = await response.json();
    const element = data.rows?.[0]?.elements?.[0];

    if (element?.status === "OK") {
      return {
        distanceValue: element.distance.value,
        durationValue: element.duration.value,
      };
    }
  } catch (error) {
    console.error(`Distance Matrix failed for mode ${options.mode}:`, error);
  }

  return null;
}

export function normalizePriceLevel(priceLevel) {
  if (typeof priceLevel === "number") {
    return priceLevel;
  }

  const mapping = {
    PRICE_LEVEL_FREE: 0,
    PRICE_LEVEL_INEXPENSIVE: 1,
    PRICE_LEVEL_MODERATE: 2,
    PRICE_LEVEL_EXPENSIVE: 3,
    PRICE_LEVEL_VERY_EXPENSIVE: 4,
  };

  return mapping[priceLevel] ?? null;
}
