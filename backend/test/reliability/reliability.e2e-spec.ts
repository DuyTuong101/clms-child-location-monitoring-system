import { generateCases } from './generator.js';
import {
  type ReliabilityApp,
  runCases,
  startReliabilityApp,
  stopReliabilityApp,
} from './http-run.js';
import { summarize } from './report.js';

const sampleSeed = 20261205;

describe('Classification and alert reliability (e2e)', () => {
  let context: ReliabilityApp;

  beforeEach(async () => {
    context = await startReliabilityApp();
  });

  afterEach(async () => {
    await stopReliabilityApp(context);
  });

  it('agrees with the oracle on a fixed-seed sample through the HTTP API', async () => {
    const summary = summarize(
      await runCases(context, generateCases(sampleSeed, 200)),
    );

    expect(summary.mismatches).toEqual([]);
    expect(summary.falseAlerts).toEqual([]);
    expect(summary.classification).toEqual({ correct: 200, total: 200 });
    expect(summary.alerts.created).toBe(summary.alerts.total);
    expect(summary.alerts.total).toBeGreaterThan(50);
    expect(summary.passed).toBe(true);
  }, 120_000);

  it('stops the run when CLMS rejects a generated geofence', async () => {
    const [valid] = generateCases(sampleSeed, 1);
    const rejected = {
      ...valid,
      index: 2,
      shape: {
        type: 'CIRCLE' as const,
        center: { lat: 0, lon: 0 },
        radiusMeters: -1,
      },
    };

    await expect(runCases(context, [valid, rejected])).rejects.toThrow(
      'Case #2: saving the geofence answered 400',
    );
  });
});
