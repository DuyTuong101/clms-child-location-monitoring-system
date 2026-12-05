import { type ReliabilityCase, generateCases } from './generator.js';
import {
  centralDistanceMeters,
  expectedResult,
  isSimpleFourPoint,
} from './oracle.js';

function tally(
  cases: ReliabilityCase[],
  key: (item: ReliabilityCase) => string,
) {
  const counts: Record<string, number> = {};
  for (const item of cases) {
    counts[key(item)] = (counts[key(item)] ?? 0) + 1;
  }
  return counts;
}

describe('reliability case generator', () => {
  const cases = generateCases(20261205, 400);

  it('repeats the same cases for the same seed and changes them for another', () => {
    expect(generateCases(20261205, 400)).toEqual(cases);
    expect(generateCases(20261206, 400)).not.toEqual(cases);
  });

  it('numbers the cases and puts the extra case of an odd count in a circle', () => {
    expect(cases.map(({ index }) => index)).toEqual(
      Array.from({ length: 400 }, (_, index) => index + 1),
    );
    expect(tally(generateCases(7, 5), ({ shape }) => shape.type)).toEqual({
      CIRCLE: 3,
      POLYGON: 2,
    });
  });

  it('splits each shape into the agreed position categories', () => {
    expect(
      tally(cases, ({ shape, category }) => `${shape.type} ${category}`),
    ).toEqual({
      'CIRCLE NEAR': 100,
      'CIRCLE INSIDE': 50,
      'CIRCLE OUTSIDE': 50,
      'POLYGON NEAR': 80,
      'POLYGON INSIDE': 50,
      'POLYGON OUTSIDE': 50,
      'POLYGON BOUNDARY': 20,
    });
    expect(
      tally(
        cases.filter(({ antimeridian }) => antimeridian),
        ({ shape }) => shape.type,
      ),
    ).toEqual({ CIRCLE: 10, POLYGON: 10 });
  });

  it('keeps every shape within the agreed test conditions', () => {
    for (const { shape, antimeridian } of cases) {
      if (shape.type === 'CIRCLE') {
        expect(shape.radiusMeters).toBeGreaterThanOrEqual(20);
        expect(shape.radiusMeters).toBeLessThanOrEqual(5_000);
        expect(Math.abs(shape.center.lat)).toBeLessThanOrEqual(80);
        const toMeridian = centralDistanceMeters(shape.center, {
          lat: shape.center.lat,
          lon: 180,
        });
        expect(toMeridian < shape.radiusMeters).toBe(antimeridian);
      } else {
        expect(isSimpleFourPoint(shape.points)).toBe(true);
        for (const { lat } of shape.points) {
          expect(Math.abs(lat)).toBeLessThanOrEqual(80.1);
        }
        const crosses =
          shape.points.some(({ lon }) => lon > 90) &&
          shape.points.some(({ lon }) => lon < -90);
        expect(crosses).toBe(antimeridian);
      }
    }
  });

  it('spans every four-point geofence from 50 m to 5 km', () => {
    const spans = generateCases(12345, 4_000).flatMap(({ shape }) =>
      shape.type === 'POLYGON'
        ? [
            Math.max(
              ...shape.points.flatMap((from) =>
                shape.points.map((to) => centralDistanceMeters(from, to)),
              ),
            ),
          ]
        : [],
    );
    expect(spans.filter((span) => span < 50 || span > 5_000)).toEqual([]);
  });

  it('generates both convex and concave four-point geofences', () => {
    const turns = cases.flatMap(({ shape, antimeridian }) => {
      if (shape.type !== 'POLYGON' || antimeridian) {
        return [];
      }
      const signs = shape.points.map((current, index) => {
        const previous = shape.points[(index + 3) % 4];
        const next = shape.points[(index + 1) % 4];
        return Math.sign(
          (current.lon - previous.lon) * (next.lat - current.lat) -
            (current.lat - previous.lat) * (next.lon - current.lon),
        );
      });
      return [new Set(signs).size === 1 ? 'convex' : 'concave'];
    });
    expect(new Set(turns)).toEqual(new Set(['convex', 'concave']));
  });

  it('labels every case with the oracle and matches its category', () => {
    for (const item of cases) {
      const { shape, position, category, expected } = item;
      expect(expectedResult(shape, position)).toBe(expected);
      if (category === 'INSIDE' || category === 'BOUNDARY') {
        expect(expected).toBe('INSIDE');
      }
      if (category === 'OUTSIDE') {
        expect(expected).toBe('OUTSIDE');
      }
      if (shape.type === 'CIRCLE') {
        const gap = Math.abs(
          centralDistanceMeters(shape.center, position) - shape.radiusMeters,
        );
        expect(gap).toBeGreaterThanOrEqual(0.001);
        if (category === 'NEAR') {
          expect(gap).toBeLessThanOrEqual(shape.radiusMeters * 0.01);
        }
      }
    }
    expect(tally(cases, ({ expected }) => expected)).toEqual({
      INSIDE: expect.any(Number),
      OUTSIDE: expect.any(Number),
    });
  });

  it('puts boundary positions on a vertex or a decimal-exact edge point', () => {
    const boundary = cases.filter(({ category }) => category === 'BOUNDARY');
    for (const { position } of boundary) {
      for (const coordinate of [position.lat, position.lon]) {
        expect(Number(coordinate.toFixed(8))).toBe(coordinate);
      }
    }
  });
});
