import { z } from 'zod';

export const gpsCoordinateFields = {
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
};

export type GpsPosition = { lat: number; lon: number; updatedAt: number };

export const maxGpsAge = 5_000;

export function isUsableGpsTime(updatedAt: number, now: number): boolean {
  const age = now - updatedAt;
  return age >= 0 && age <= maxGpsAge;
}

export function remainingFreshMs(
  updatedAt: number,
  now: number,
): number | null {
  return isUsableGpsTime(updatedAt, now)
    ? maxGpsAge + 1 - (now - updatedAt)
    : null;
}

export function reportedPosition({ lat, lon, updatedAt }: GpsPosition) {
  return { lat, lon, updatedAt: new Date(updatedAt).toISOString() };
}
