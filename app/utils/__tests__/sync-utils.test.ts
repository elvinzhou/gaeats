import { describe, expect, it } from "vitest";
import { chooseNextPoiSyncAt } from "../sync-utils.server";

describe("chooseNextPoiSyncAt", () => {
  it("defaults to a 30-day cycle", () => {
    const now = new Date("2024-01-01T00:00:00Z");
    const next = chooseNextPoiSyncAt({ now });

    expect(next.toISOString()).toBe("2024-01-31T00:00:00.000Z");
  });

  it("schedules a full cycle out regardless of fleet size", () => {
    const now = new Date("2024-01-01T00:00:00Z");
    const next = chooseNextPoiSyncAt({ now, desiredCycleDays: 90 });

    expect(next.toISOString()).toBe("2024-03-31T00:00:00.000Z");
  });

  it("handles large desiredCycleDays (e.g. 1 year)", () => {
    const now = new Date("2024-01-01T00:00:00Z");
    const next = chooseNextPoiSyncAt({ now, desiredCycleDays: 365 });

    // 2024 is a leap year, so 365 days from 2024-01-01 is 2024-12-31
    expect(next.toISOString()).toBe("2024-12-31T00:00:00.000Z");
  });
});
