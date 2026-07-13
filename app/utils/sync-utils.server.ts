export interface ChooseNextPoiSyncAtOptions {
  now?: Date;
  desiredCycleDays?: number;
}

// Keep in lockstep with scripts/lib/sync-utils.js.
export function chooseNextPoiSyncAt(options: ChooseNextPoiSyncAtOptions) {
  const { now = new Date(), desiredCycleDays = 30 } = options;

  const next = new Date(now);
  next.setUTCDate(next.getUTCDate() + desiredCycleDays);
  return next;
}
