// Prompt and response handling for the Gemini POI recommendations pipeline.
// Kept free of I/O so the parsing rules are unit-testable.
import { parseJson } from "./gemini-utils.js";

export const MAX_RECOMMENDATIONS_PER_TYPE = 5;

// One grounded request per airport covers both POI types, so each airport
// costs a single grounded prompt against the free tier.
export function buildRecommendationPrompt(airport) {
  const where = [airport.name, airport.city, airport.state].filter(Boolean).join(", ");
  return `Search the web for restaurants and attractions that visiting pilots specifically recommend near ${airport.code} airport (${where}). Look for pilot forums, "$100 hamburger" destination lists, airport restaurant reviews, and fly-in recommendations. Prefer places on the airport itself or a short walk/drive away.

Respond with raw JSON only (no markdown):
{"restaurants":[{"name":"...","note":"why pilots recommend it, in one sentence","locationHint":"on-field / street address / nearby landmark"}],"attractions":[{"name":"...","note":"...","locationHint":"..."}]}

- Up to ${MAX_RECOMMENDATIONS_PER_TYPE} of each, best first; use [] when you find none.
- Only include places actual people recommend for this airport — do not pad with generic nearby search results, and do not invent places.
- note: quote or paraphrase what makes it a pilot favorite (e.g. "classic $100 hamburger stop, short walk from transient parking").

Return {"restaurants":[],"attractions":[]} if nothing found.`;
}

/**
 * Parse a Gemini response into { RESTAURANT: [...], ATTRACTION: [...] } of
 * { name, note, locationHint }. Malformed or empty responses yield empty
 * lists — the collect step treats that as "fall back to Places".
 */
export function parseRecommendations(text) {
  const parsed = parseJson(text);
  if (!parsed || typeof parsed !== "object") {
    return { RESTAURANT: [], ATTRACTION: [] };
  }

  return {
    RESTAURANT: sanitizeRecommendationList(parsed.restaurants),
    ATTRACTION: sanitizeRecommendationList(parsed.attractions),
  };
}

function sanitizeRecommendationList(list) {
  if (!Array.isArray(list)) return [];

  return list
    .filter(
      (rec) =>
        rec &&
        typeof rec === "object" &&
        typeof rec.name === "string" &&
        rec.name.trim().length > 1
    )
    .slice(0, MAX_RECOMMENDATIONS_PER_TYPE)
    .map((rec) => ({
      name: rec.name.trim(),
      note:
        typeof rec.note === "string" && rec.note.trim()
          ? rec.note.trim().slice(0, 500)
          : null,
      locationHint:
        typeof rec.locationHint === "string" && rec.locationHint.trim()
          ? rec.locationHint.trim()
          : null,
    }));
}
