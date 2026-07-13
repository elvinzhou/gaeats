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

// Airports due for a POI refresh, highest priority first, optionally capped.
// Never-synced airports (no nextPoiSyncAt) are always due.
export function filterDueAirports(airports, options = {}) {
  const { now = new Date(), limit } = options;

  const due = sortAirportsForSync(airports).filter((airport) => {
    if (!airport.nextPoiSyncAt) return true;
    return new Date(airport.nextPoiSyncAt).getTime() <= now.getTime();
  });

  return limit ? due.slice(0, Math.max(1, limit)) : due;
}

// Normalize a POI name for cross-source matching (Gemini recommendation text
// vs. Google Places display names): lowercase, fold accents, drop punctuation
// and a leading article.
export function normalizePoiName(name) {
  return (name ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['\u2019]/g, "") // "Sally's" -> "sallys", not "sally s"
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^the /, "");
}

// Same place if the normalized names are equal, or one contains the other
// ("Sallys Cafe" vs "Sallys Cafe and Bakery"). The 4-char floor keeps short
// generic tokens ("cafe", "bar") from matching everything.
export function poiNamesMatch(a, b) {
  const nameA = normalizePoiName(a);
  const nameB = normalizePoiName(b);
  if (!nameA || !nameB) return false;
  if (nameA === nameB) return true;

  const [shorter, longer] =
    nameA.length <= nameB.length ? [nameA, nameB] : [nameB, nameA];
  return shorter.length >= 4 && longer.includes(shorter);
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
