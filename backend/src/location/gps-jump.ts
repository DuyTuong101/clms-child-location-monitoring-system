import { type GpsPosition, maxGpsAge } from './gps-position.js';

const maxPlausibleSpeedMetersPerSecond = 50;
const minElapsedMs = 1_000;
const earthRadiusMeters = 6_371_008.8;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function distanceMeters(from: GpsPosition, to: GpsPosition): number {
  const deltaLat = radians(to.lat - from.lat);
  const deltaLon = radians(to.lon - from.lon);
  const haversine =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(radians(from.lat)) *
      Math.cos(radians(to.lat)) *
      Math.sin(deltaLon / 2) ** 2;
  return 2 * earthRadiusMeters * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

export function gpsJumpSpeed(
  anchor: GpsPosition,
  next: GpsPosition,
): number | undefined {
  const elapsedMs = next.updatedAt - anchor.updatedAt;
  if (elapsedMs > maxGpsAge) {
    return undefined;
  }
  const speed =
    distanceMeters(anchor, next) / (Math.max(elapsedMs, minElapsedMs) / 1_000);
  return speed > maxPlausibleSpeedMetersPerSecond ? speed : undefined;
}
