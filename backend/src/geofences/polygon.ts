import { z } from 'zod';
import { gpsCoordinateFields } from '../location/gps-position.js';

const point = z.strictObject(gpsCoordinateFields);

const polygonShape = z.strictObject({
  type: z.literal('POLYGON'),
  points: z.tuple([point, point, point, point]),
});

export type Polygon = z.infer<typeof polygonShape>;

type Coordinate = z.infer<typeof point>;
type PlanePoint = { x: bigint; y: bigint };
type Boundary = [PlanePoint, PlanePoint, PlanePoint, PlanePoint];

const maxCoordinateDecimalPlaces = 324;
const unitsPerDegree = 10n ** BigInt(maxCoordinateDecimalPlaces);
const halfTurn = 180n * unitsPerDegree;
const fullTurn = 2n * halfTurn;
const pole = 90n * unitsPerDegree;

export const polygonBody = polygonShape.refine(validPolygon);

function scaledDecimal(value: number): bigint {
  const [coefficient, exponent = '0'] = value.toString().split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  const power = maxCoordinateDecimalPlaces + Number(exponent) - fraction.length;
  return BigInt(whole + fraction) * 10n ** BigInt(power);
}

function planePoint({ lon, lat }: Coordinate): PlanePoint {
  return { x: scaledDecimal(lon), y: scaledDecimal(lat) };
}

function longitudeDisplacement(from: PlanePoint, to: PlanePoint): bigint {
  const delta = to.x - from.x;
  if (delta > halfTurn) return delta - fullTurn;
  if (delta < -halfTurn) return delta + fullTurn;
  return delta;
}

function unwrap({ points }: Polygon): Boundary | undefined {
  const [a, b, c, d] = points.map(planePoint);
  const ab = longitudeDisplacement(a, b);
  const bc = longitudeDisplacement(b, c);
  const cd = longitudeDisplacement(c, d);
  const da = longitudeDisplacement(d, a);
  if (
    [ab, bc, cd, da].some(
      (delta) => delta === halfTurn || delta === -halfTurn,
    ) ||
    ab + bc + cd + da !== 0n
  ) {
    return undefined;
  }
  return [
    a,
    { x: a.x + ab, y: b.y },
    { x: a.x + ab + bc, y: c.y },
    { x: a.x + ab + bc + cd, y: d.y },
  ];
}

function orientation(a: PlanePoint, b: PlanePoint, c: PlanePoint): bigint {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function between(value: bigint, first: bigint, last: bigint): boolean {
  return (first <= value && value <= last) || (last <= value && value <= first);
}

function inSegmentBounds(
  a: PlanePoint,
  b: PlanePoint,
  point: PlanePoint,
): boolean {
  return between(point.x, a.x, b.x) && between(point.y, a.y, b.y);
}

function intersects(
  a: PlanePoint,
  b: PlanePoint,
  c: PlanePoint,
  d: PlanePoint,
): boolean {
  const abc = orientation(a, b, c);
  const abd = orientation(a, b, d);
  const cda = orientation(c, d, a);
  const cdb = orientation(c, d, b);
  return (
    (abc * abd < 0n && cda * cdb < 0n) ||
    (abc === 0n && inSegmentBounds(a, b, c)) ||
    (abd === 0n && inSegmentBounds(a, b, d)) ||
    (cda === 0n && inSegmentBounds(c, d, a)) ||
    (cdb === 0n && inSegmentBounds(c, d, b))
  );
}

function validPolygon(polygon: Polygon): boolean {
  const boundary = unwrap(polygon);
  if (!boundary || boundary.some(({ y }) => y === pole || y === -pole)) {
    return false;
  }
  if (
    new Set(boundary.map(({ x, y }) => `${x},${y}`)).size !== boundary.length
  ) {
    return false;
  }

  const [a, b, c, d] = boundary;
  const corners = [
    [d, a, b],
    [a, b, c],
    [b, c, d],
    [c, d, a],
  ] as const;
  return (
    !intersects(a, b, c, d) &&
    !intersects(b, c, d, a) &&
    corners.every(
      ([before, middle, after]) =>
        orientation(before, middle, after) !== 0n ||
        inSegmentBounds(before, after, middle),
    ) &&
    orientation(a, b, c) + orientation(a, c, d) !== 0n
  );
}

export function containsPolygon(
  polygon: Polygon,
  position: Coordinate,
): boolean {
  const boundary = unwrap(polygon);
  if (!boundary) return false;

  const [a, b, c, d] = boundary;
  const left = boundary.reduce(
    (lowest, { x }) => (x < lowest ? x : lowest),
    a.x,
  );
  const positionPoint = planePoint(position);
  const offset = (positionPoint.x - left) % fullTurn;
  const point = {
    x: left + ((offset + fullTurn) % fullTurn),
    y: positionPoint.y,
  };

  let inside = false;
  for (const [from, to] of [
    [a, b],
    [b, c],
    [c, d],
    [d, a],
  ]) {
    const side = orientation(from, to, point);
    if (side === 0n && inSegmentBounds(from, to, point)) return true;

    const startsAboveRay = from.y > point.y;
    const endsAboveRay = to.y > point.y;
    const edgeRises = to.y > from.y;
    const pointIsLeftOfEdge = side > 0n;
    if (startsAboveRay !== endsAboveRay && pointIsLeftOfEdge === edgeRises) {
      inside = !inside;
    }
  }
  return inside;
}

function cornerPoints(boundary: Boundary): PlanePoint[] {
  return boundary.filter((point, index) => {
    const before = boundary[(index + boundary.length - 1) % boundary.length];
    const after = boundary[(index + 1) % boundary.length];
    return orientation(before, point, after) !== 0n;
  });
}

export function samePolygon(left: Polygon, right: Polygon): boolean {
  const leftBoundary = unwrap(left);
  const rightBoundary = unwrap(right);
  if (!leftBoundary || !rightBoundary) return false;

  const leftCorners = cornerPoints(leftBoundary);
  const rightCorners = cornerPoints(rightBoundary);
  const count = leftCorners.length;
  if (count !== rightCorners.length) return false;

  const anchor = leftCorners[0];
  return rightCorners.some((candidate, start) => {
    const shift = candidate.x - anchor.x;
    if (shift % fullTurn !== 0n || candidate.y !== anchor.y) return false;

    return [1, -1].some((direction) =>
      leftCorners.every(({ x, y }, offset) => {
        const other =
          rightCorners[(start + count + direction * offset) % count];
        return x + shift === other.x && y === other.y;
      }),
    );
  });
}
