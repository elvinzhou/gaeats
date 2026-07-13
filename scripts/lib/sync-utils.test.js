import { describe, expect, it } from "vitest";
import {
  calculateDistanceMeters,
  chooseNextPoiSyncAt,
  chooseTravelModes,
  derivePoiCategory,
  derivePoiSubcategory,
  filterDueAirports,
  needsTravelMetricsRefresh,
  normalizePoiName,
  normalizePoiType,
  poiNamesMatch,
  sortAirportsForSync,
} from "./sync-utils.js";

describe("sync-utils", () => {
  it("calculates distance in meters", () => {
    const distance = calculateDistanceMeters(
      { latitude: 37.4611, longitude: -122.115 },
      { latitude: 37.5119, longitude: -122.2495 }
    );

    expect(distance).toBeGreaterThan(12000);
    expect(distance).toBeLessThan(14000);
  });

  it("derives category and subcategory from google place payloads", () => {
    const place = {
      primaryType: "restaurant",
      types: ["restaurant", "brunch_restaurant"],
    };

    expect(derivePoiCategory(place)).toBe("restaurant");
    expect(derivePoiSubcategory(place)).toBe("brunch_restaurant");
  });

  it("normalizes poi types", () => {
    expect(normalizePoiType("ATTRACTION")).toBe("ATTRACTION");
    expect(normalizePoiType("anything-else")).toBe("RESTAURANT");
  });

  it("schedules the next sync a full cycle out", () => {
    const next = chooseNextPoiSyncAt({
      now: new Date("2026-03-09T00:00:00.000Z"),
      desiredCycleDays: 90,
    });

    expect(next.toISOString()).toBe("2026-06-07T00:00:00.000Z");
  });

  it("defaults to a 30-day cycle", () => {
    const next = chooseNextPoiSyncAt({
      now: new Date("2026-03-09T00:00:00.000Z"),
    });

    expect(next.toISOString()).toBe("2026-04-08T00:00:00.000Z");
  });

  it("gates travel modes by straight-line distance", () => {
    expect(chooseTravelModes(500)).toEqual(["walking", "bicycling", "driving"]);
    expect(chooseTravelModes(3000)).toEqual(["bicycling", "driving"]);
    expect(chooseTravelModes(4500)).toEqual(["driving"]);
    // Unknown distance falls back to driving only
    expect(chooseTravelModes(undefined)).toEqual(["driving"]);
  });

  it("never requests transit", () => {
    expect(chooseTravelModes(100)).not.toContain("transit");
  });

  it("refreshes travel metrics only when missing or stale", () => {
    const now = new Date("2026-03-09T00:00:00.000Z");

    expect(needsTravelMetricsRefresh(null, { now })).toBe(true);
    expect(needsTravelMetricsRefresh(undefined, { now })).toBe(true);
    expect(
      needsTravelMetricsRefresh(new Date("2026-01-01T00:00:00.000Z"), { now })
    ).toBe(false);
    expect(
      needsTravelMetricsRefresh(new Date("2024-03-01T00:00:00.000Z"), { now })
    ).toBe(true);
  });

  it("keeps only due airports, capped by limit", () => {
    const now = new Date("2026-03-11T00:00:00.000Z");
    const due = filterDueAirports(
      [
        { code: "NEVER", nextPoiSyncAt: null, syncPriority: 100 },
        { code: "DUE", nextPoiSyncAt: "2026-03-10T00:00:00.000Z", syncPriority: 100 },
        { code: "FUTURE", nextPoiSyncAt: "2026-06-01T00:00:00.000Z", syncPriority: 100 },
      ],
      { now, limit: 5 }
    );

    expect(due.map((a) => a.code).sort()).toEqual(["DUE", "NEVER"]);

    const capped = filterDueAirports(
      [
        { code: "A", nextPoiSyncAt: null },
        { code: "B", nextPoiSyncAt: null },
      ],
      { now, limit: 1 }
    );
    expect(capped).toHaveLength(1);
  });

  it("normalizes POI names for matching", () => {
    expect(normalizePoiName("The Café & Grill!")).toBe("cafe and grill");
    expect(normalizePoiName("Sally's Diner")).toBe("sallys diner");
  });

  it("matches POI names across sources", () => {
    expect(poiNamesMatch("Sally's Cafe", "Sallys Cafe and Bakery")).toBe(true);
    expect(poiNamesMatch("Hangar Café", "The Hangar Cafe")).toBe(true);
    expect(poiNamesMatch("Air Museum", "Pacific Coast Air Museum")).toBe(true);
    // Short generic tokens must not match everything
    expect(poiNamesMatch("Bar", "Barnstormer BBQ")).toBe(false);
    expect(poiNamesMatch("", "Anything")).toBe(false);
  });

  it("sorts airports by due time then priority", () => {
    const sorted = sortAirportsForSync([
      { code: "B", nextPoiSyncAt: "2026-03-12T00:00:00.000Z", syncPriority: 80 },
      { code: "A", nextPoiSyncAt: "2026-03-10T00:00:00.000Z", syncPriority: 120 },
      { code: "C", nextPoiSyncAt: "2026-03-10T00:00:00.000Z", syncPriority: 60 },
    ]);

    expect(sorted.map((airport) => airport.code)).toEqual(["C", "A", "B"]);
  });
});
