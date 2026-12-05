import { Injectable } from '@nestjs/common';
import type {
  CheckedPosition,
  Geofence,
  GeofenceChecker,
} from './geofence-checker.js';

type Decimal = { coefficient: bigint; exponent: number };
type Vertex = { x: bigint; y: bigint };

const meanEarthRadiusMeters = 6_371_008.8;
const boundaryRatio = 1 + 2 ** -48;
const decimalPattern = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function cosineOfLatitude(lat: number): number {
  return Math.sin(radians(90 - Math.abs(lat)));
}

function longitudeDelta(from: number, to: number): number {
  const sum = to - from;
  const toPart = sum + from;
  const fromPart = sum - toPart;
  const roundingError = to - toPart + (-from - fromPart);
  const wrapped = sum > 180 ? sum - 360 : sum < -180 ? sum + 360 : sum;
  return wrapped + roundingError;
}

function centralAngle(
  center: CheckedPosition,
  position: CheckedPosition,
): number {
  const deltaLongitude = radians(longitudeDelta(center.lon, position.lon));
  const sinCenter = Math.sin(radians(center.lat));
  const sinPosition = Math.sin(radians(position.lat));
  const cosCenter = cosineOfLatitude(center.lat);
  const cosPosition = cosineOfLatitude(position.lat);
  const east = cosPosition * Math.sin(deltaLongitude);
  const north =
    cosCenter * sinPosition -
    sinCenter * cosPosition * Math.cos(deltaLongitude);
  const along =
    sinCenter * sinPosition +
    cosCenter * cosPosition * Math.cos(deltaLongitude);
  return Math.atan2(Math.hypot(east, north), along);
}

function parseDecimal(value: number): Decimal {
  const match = decimalPattern.exec(String(value));
  if (!match) {
    throw new RangeError('Coordinate is not a finite decimal.');
  }
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  return {
    coefficient: BigInt(`${sign}${whole}${fraction}`),
    exponent: Number(exponent) - fraction.length,
  };
}

function toCommonScale(values: number[]): bigint[] {
  const decimals = values.map(parseDecimal);
  const smallest = Math.min(...decimals.map(({ exponent }) => exponent));
  return decimals.map(
    ({ coefficient, exponent }) =>
      coefficient * 10n ** BigInt(exponent - smallest),
  );
}

function shortestStep(from: bigint, to: bigint, halfTurn: bigint): bigint {
  const step = to - from;
  if (step > halfTurn) return step - 2n * halfTurn;
  if (step < -halfTurn) return step + 2n * halfTurn;
  return step;
}

function cross(origin: Vertex, end: Vertex, point: Vertex): bigint {
  return (
    (end.x - origin.x) * (point.y - origin.y) -
    (point.x - origin.x) * (end.y - origin.y)
  );
}

function onSegment(start: Vertex, end: Vertex, point: Vertex): boolean {
  return (
    cross(start, end, point) === 0n &&
    (point.x - start.x) * (point.x - end.x) <= 0n &&
    (point.y - start.y) * (point.y - end.y) <= 0n
  );
}

function windingNumber(ring: Vertex[], point: Vertex): number {
  let winding = 0;
  ring.forEach((start, index) => {
    const end = ring[(index + 1) % ring.length];
    if (start.y <= point.y) {
      if (end.y > point.y && cross(start, end, point) > 0n) winding += 1;
    } else if (end.y <= point.y && cross(start, end, point) < 0n) {
      winding -= 1;
    }
  });
  return winding;
}

function containsQuadrilateral(
  points: CheckedPosition[],
  position: CheckedPosition,
): boolean {
  const scaled = toCommonScale([
    180,
    ...points.flatMap(({ lon, lat }) => [lon, lat]),
    position.lon,
    position.lat,
  ]);
  const [halfTurn, ...rest] = scaled;
  const corners = points.map((_, index) => ({
    lon: rest[2 * index],
    lat: rest[2 * index + 1],
  }));
  const pointLon = rest[2 * points.length];
  const pointLat = rest[2 * points.length + 1];

  const ring: Vertex[] = [];
  let x = corners[0].lon;
  corners.forEach((corner, index) => {
    if (index > 0) {
      x += shortestStep(corners[index - 1].lon, corner.lon, halfTurn);
    }
    ring.push({ x, y: corner.lat });
  });
  const closing = shortestStep(
    corners[corners.length - 1].lon,
    corners[0].lon,
    halfTurn,
  );
  if (x + closing !== ring[0].x) {
    throw new RangeError('Boundary does not close without winding.');
  }

  const fullTurn = 2n * halfTurn;
  const xs = ring.map((vertex) => vertex.x);
  const lowest = xs.reduce((low, value) => (value < low ? value : low));
  const highest = xs.reduce((high, value) => (value > high ? value : high));
  for (let shift = -2n; shift <= 2n; shift += 1n) {
    const candidate = { x: pointLon + shift * fullTurn, y: pointLat };
    if (candidate.x < lowest || candidate.x > highest) continue;
    const touchesBoundary = ring.some((start, index) =>
      onSegment(start, ring[(index + 1) % ring.length], candidate),
    );
    if (touchesBoundary || windingNumber(ring, candidate) !== 0) {
      return true;
    }
  }
  return false;
}

@Injectable()
export class SecondaryGeofenceChecker implements GeofenceChecker {
  contains(geofence: Geofence, position: CheckedPosition): boolean {
    if (geofence.type === 'CIRCLE') {
      const distance =
        meanEarthRadiusMeters * centralAngle(geofence.center, position);
      return distance <= geofence.radiusMeters * boundaryRatio;
    }
    return containsQuadrilateral(geofence.points, position);
  }
}
