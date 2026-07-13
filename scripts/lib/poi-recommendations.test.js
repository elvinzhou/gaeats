import { describe, expect, it } from "vitest";
import {
  MAX_RECOMMENDATIONS_PER_TYPE,
  buildRecommendationPrompt,
  parseRecommendations,
} from "./poi-recommendations.js";

describe("buildRecommendationPrompt", () => {
  it("names the airport and demands raw JSON", () => {
    const prompt = buildRecommendationPrompt({
      code: "KPAO",
      name: "Palo Alto Airport",
      city: "Palo Alto",
      state: "CA",
    });

    expect(prompt).toContain("KPAO");
    expect(prompt).toContain("Palo Alto Airport, Palo Alto, CA");
    expect(prompt).toContain("raw JSON only");
  });

  it("tolerates missing name and state", () => {
    const prompt = buildRecommendationPrompt({ code: "KXYZ", city: "Somewhere" });
    expect(prompt).toContain("KXYZ airport (Somewhere)");
  });
});

describe("parseRecommendations", () => {
  it("parses fenced JSON into typed lists", () => {
    const text = [
      "```json",
      JSON.stringify({
        restaurants: [{ name: "Sally's Cafe", note: "great burgers", locationHint: "on-field" }],
        attractions: [{ name: "Air Museum" }],
      }),
      "```",
    ].join("\n");

    const recs = parseRecommendations(text);
    expect(recs.RESTAURANT).toEqual([
      { name: "Sally's Cafe", note: "great burgers", locationHint: "on-field" },
    ]);
    expect(recs.ATTRACTION).toEqual([{ name: "Air Museum", note: null, locationHint: null }]);
  });

  it("returns empty lists for junk, empty, or non-JSON responses", () => {
    expect(parseRecommendations("no idea, sorry")).toEqual({ RESTAURANT: [], ATTRACTION: [] });
    expect(parseRecommendations("")).toEqual({ RESTAURANT: [], ATTRACTION: [] });
    expect(parseRecommendations('{"restaurants": "not-a-list"}')).toEqual({
      RESTAURANT: [],
      ATTRACTION: [],
    });
  });

  it("drops entries without a usable name and caps list length", () => {
    const recs = parseRecommendations(
      JSON.stringify({
        restaurants: [
          { name: "" },
          { note: "nameless" },
          null,
          ...Array.from({ length: 10 }, (_, i) => ({ name: `Spot ${i}` })),
        ],
        attractions: [],
      })
    );

    expect(recs.RESTAURANT).toHaveLength(MAX_RECOMMENDATIONS_PER_TYPE);
    expect(recs.RESTAURANT[0].name).toBe("Spot 0");
  });

  it("truncates runaway notes", () => {
    const recs = parseRecommendations(
      JSON.stringify({ restaurants: [{ name: "Diner", note: "x".repeat(2000) }] })
    );
    expect(recs.RESTAURANT[0].note).toHaveLength(500);
  });
});
