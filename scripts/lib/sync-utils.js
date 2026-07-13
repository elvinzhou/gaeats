export function calculateDistanceMeters(pointA, pointB) {
  const earthRadiusMeters = 6371000;
  const dLat = toRadians(pointB.latitude - pointA.latitude);
  const dLon = toRadians(pointB.longitude - pointA.longitude);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(pointA.latitude)) *
      Math.cos(toRadians(pointB.latitude)) *
      Math.sin(dLon / 2) ** 2;

  return 2 * earthRadiusMeters * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function derivePoiCategory(place) {
  if (place.primaryType) {
    return place.primaryType;
  }

  return place.types?.[0] ?? null;
}

export function derivePoiSubcategory(place) {
  return place.types?.[1] ?? null;
}

export function normalizePoiType(kind) {
  return kind === "ATTRACTION" ? "ATTRACTION" : "RESTAURANT";
}

export function chooseNextPoiSyncAt(options = {}) {
  const { now = new Date(), desiredCycleDays = 30 } = options;

  const next = new Date(now);
  next.setUTCDate(next.getUTCDate() + desiredCycleDays);
  return next;
}

// Straight-line cutoffs (meters) beyond which a mode can never beat the
// preferred-mode thresholds in sync-google-pois.js (20-min walk, 15-min bike),
// so requesting it from the Distance Matrix API would be a wasted billed
// element. Route distance is always >= straight-line distance, and the cutoffs
// include slack: 2.5 km straight-line is already a ~30-min walk at 5 km/h.
// Transit is intentionally absent — GA airports essentially never have transit
// that beats walking/biking for POIs within the search radius, and every
// no-route response is still billed.
const TRAVEL_MODE_MAX_STRAIGHT_LINE_METERS = {
  walking: 2500,
  bicycling: 4000,
  driving: Infinity,
};

export function chooseTravelModes(straightLineDistanceMeters) {
  const distance = Number.isFinite(straightLineDistanceMeters)
    ? straightLineDistanceMeters
    : Infinity;

  return Object.entries(TRAVEL_MODE_MAX_STRAIGHT_LINE_METERS)
    .filter(([, maxMeters]) => distance <= maxMeters)
    .map(([mode]) => mode);
}

export function needsTravelMetricsRefresh(lastCalculatedAt, options = {}) {
  const { now = new Date(), maxAgeDays = 365 } = options;

  if (!lastCalculatedAt) return true;

  const ageMs = now.getTime() - new Date(lastCalculatedAt).getTime();
  return ageMs >= maxAgeDays * 24 * 60 * 60 * 1000;
}

export function sortAirportsForSync(airports) {
  return [...airports].sort((left, right) => {
    // 1. Regional priority (NorCal > West Coast > Other)
    if (left.regionPriority !== right.regionPriority) {
      return left.regionPriority - right.regionPriority;
    }

    // 2. Freshness (Oldest sync/never synced first)
    const leftDue = left.nextPoiSyncAt ? new Date(left.nextPoiSyncAt).getTime() : 0;
    const rightDue = right.nextPoiSyncAt ? new Date(right.nextPoiSyncAt).getTime() : 0;

    if (leftDue !== rightDue) {
      return leftDue - rightDue;
    }

    // 3. Explicit sync priority
    return (left.syncPriority ?? 100) - (right.syncPriority ?? 100);
  });
}

function toRadians(value) {
  return (value * Math.PI) / 180;
}
