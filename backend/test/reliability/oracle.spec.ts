import {
  type OracleShape,
  expectedResult,
  isSimpleFourPoint,
} from './oracle.js';

type LonLat = readonly [lon: number, lat: number];

function circleAt([lon, lat]: LonLat, radiusMeters: number): OracleShape {
  return { type: 'CIRCLE', center: { lat, lon }, radiusMeters };
}

function polygonAt(...corners: [LonLat, LonLat, LonLat, LonLat]): OracleShape {
  const [a, b, c, d] = corners.map(([lon, lat]) => ({ lat, lon }));
  return { type: 'POLYGON', points: [a, b, c, d] };
}

describe('reliability oracle', () => {
  it.each([
    {
      name: 'a 1 km circle at the origin',
      shape: circleAt([0, 0], 1_000),
      cases: [
        [0, 0, 'INSIDE'],
        [0.008, 0, 'INSIDE'],
        [0.02, 0, 'OUTSIDE'],
        [0, 0.01, 'OUTSIDE'],
      ],
    },
    {
      name: 'an equatorial circle whose boundary passes through one degree of longitude',
      shape: circleAt([0, 0], 111_195.0802335329),
      cases: [
        [1, 0, 'UNDECIDED'],
        [-1, 0, 'UNDECIDED'],
        [0, 1, 'UNDECIDED'],
        [0.999999, 0, 'INSIDE'],
        [1.000001, 0, 'OUTSIDE'],
      ],
    },
    {
      name: 'a 100 m circle across the antimeridian',
      shape: circleAt([180, 10], 100),
      cases: [
        [-179.9995, 10, 'INSIDE'],
        [179.9995, 10, 'INSIDE'],
        [-179.998, 10, 'OUTSIDE'],
        [0, 10, 'OUTSIDE'],
      ],
    },
    {
      name: 'a circle centred on the north pole',
      shape: circleAt([0, 90], 1_000),
      cases: [
        [45, 89.995, 'INSIDE'],
        [-135, 89.995, 'INSIDE'],
        [123, 89.99, 'OUTSIDE'],
      ],
    },
    {
      name: 'a decimal diagonal with vertices and both sides of an edge',
      shape: polygonAt(
        [106.6, 10.7],
        [106.7, 10.8],
        [106.7, 10.9],
        [106.6, 10.9],
      ),
      cases: [
        [106.65, 10.8, 'INSIDE'],
        [106.65, 10.75, 'INSIDE'],
        [106.7, 10.8, 'INSIDE'],
        [106.6, 10.7, 'INSIDE'],
        [106.65, 10.9, 'INSIDE'],
        [106.65, 10.749999999999998, 'OUTSIDE'],
        [106.65, 10.750000000000002, 'INSIDE'],
        [106.75, 10.85, 'OUTSIDE'],
      ],
    },
    {
      name: 'a concave boundary',
      shape: polygonAt([0, 0], [6, 0], [2, 2], [0, 6]),
      cases: [
        [3, 1, 'INSIDE'],
        [3, 3, 'OUTSIDE'],
        [2, 2, 'INSIDE'],
        [4, 1, 'INSIDE'],
        [1, 4, 'INSIDE'],
        [5, 5, 'OUTSIDE'],
      ],
    },
    {
      name: 'a concave boundary starting at its reflex vertex',
      shape: polygonAt([2, 2], [0, 6], [0, 0], [6, 0]),
      cases: [
        [3, 1, 'INSIDE'],
        [3, 3, 'OUTSIDE'],
        [1, 1, 'INSIDE'],
        [5, 5, 'OUTSIDE'],
      ],
    },
    {
      name: 'a straight-through middle vertex',
      shape: polygonAt([0, 0], [2, 0], [4, 0], [0, 4]),
      cases: [
        [1, 1, 'INSIDE'],
        [2, 0, 'INSIDE'],
        [3, 0, 'INSIDE'],
        [-1, 0, 'OUTSIDE'],
        [5, 0, 'OUTSIDE'],
      ],
    },
    {
      name: 'an antimeridian boundary',
      shape: polygonAt([179.9, 10], [-179.9, 10], [-179.9, 11], [179.9, 11]),
      cases: [
        [179.95, 10.5, 'INSIDE'],
        [-179.95, 10.5, 'INSIDE'],
        [180, 10, 'INSIDE'],
        [-180, 10, 'INSIDE'],
        [0, 10.5, 'OUTSIDE'],
        [-179.89999999999998, 10.5, 'OUTSIDE'],
        [179.95, 11.000000000000002, 'OUTSIDE'],
      ],
    },
    {
      name: 'an unwrapped interval wider than half a turn',
      shape: polygonAt([0, 0], [120, 1], [-120, 0], [120, -1]),
      cases: [
        [-170, 0, 'INSIDE'],
        [-60, 0, 'OUTSIDE'],
        [120, 1, 'INSIDE'],
        [-120, 0, 'INSIDE'],
      ],
    },
    {
      name: 'positive area at the smallest decimal scale',
      shape: polygonAt([0, 0], [1e-323, 0], [1e-323, 1e-323], [0, 1e-323]),
      cases: [
        [5e-324, 5e-324, 'INSIDE'],
        [1.5e-323, 5e-324, 'OUTSIDE'],
        [0, 1e-323, 'INSIDE'],
      ],
    },
    {
      name: 'a clockwise square',
      shape: polygonAt(
        [-0.01, -0.01],
        [-0.01, 0.01],
        [0.01, 0.01],
        [0.01, -0.01],
      ),
      cases: [
        [0, 0, 'INSIDE'],
        [0.01, 0, 'INSIDE'],
        [0.02, 0, 'OUTSIDE'],
        [0, -0.010000000000000002, 'OUTSIDE'],
      ],
    },
  ] as const)('labels positions against $name', ({ shape, cases }) => {
    const observed = cases.map(([lon, lat]) => [
      lon,
      lat,
      expectedResult(shape, { lat, lon }),
    ]);
    expect(observed).toEqual(cases);
  });

  it.each([
    {
      name: 'a convex square',
      points: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      simple: true,
    },
    {
      name: 'a concave dart',
      points: [
        [0, 0],
        [6, 0],
        [2, 2],
        [0, 6],
      ],
      simple: true,
    },
    {
      name: 'an antimeridian rectangle',
      points: [
        [179.9, 10],
        [-179.9, 10],
        [-179.9, 11],
        [179.9, 11],
      ],
      simple: true,
    },
    {
      name: 'a bow tie',
      points: [
        [0, 0],
        [1, 1],
        [1, 0],
        [0, 1],
      ],
      simple: false,
    },
    {
      name: 'three collinear vertices',
      points: [
        [0, 0],
        [2, 0],
        [4, 0],
        [0, 4],
      ],
      simple: false,
    },
    {
      name: 'a vertex touching an edge',
      points: [
        [0, 0],
        [4, 0],
        [2, 0],
        [2, 4],
      ],
      simple: false,
    },
    {
      name: 'an edge of half a turn',
      points: [
        [0, 0],
        [180, 0],
        [180, 1],
        [0, 1],
      ],
      simple: false,
    },
  ] as const)(
    'accepts only simple generated shapes: $name',
    ({ points, simple }) => {
      const positions = points.map(([lon, lat]) => ({ lat, lon }));
      expect(isSimpleFourPoint(positions)).toBe(simple);
    },
  );
});
