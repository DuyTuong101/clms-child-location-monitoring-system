import type { ReliabilityCase } from './generator.js';
import { type CaseOutcome, formatReport, summarize } from './report.js';

const reportedAt = '2026-01-01T00:00:06.000Z';

function sample(
  index: number,
  expected: 'INSIDE' | 'OUTSIDE',
): ReliabilityCase {
  return {
    index,
    shape: { type: 'CIRCLE', center: { lat: 0, lon: 0 }, radiusMeters: 100 },
    category: expected,
    antimeridian: false,
    position: { lat: 0, lon: expected === 'INSIDE' ? 0 : 0.01 },
    expected,
  };
}

function agreeing(item: ReliabilityCase): CaseOutcome {
  return {
    item,
    reportedAt,
    result: item.expected,
    alert:
      item.expected === 'OUTSIDE'
        ? { ...item.position, updatedAt: reportedAt }
        : null,
  };
}

function outcomes(count: number): CaseOutcome[] {
  return Array.from({ length: count }, (_, offset) =>
    agreeing(sample(offset + 1, offset % 2 === 0 ? 'INSIDE' : 'OUTSIDE')),
  );
}

describe('reliability report', () => {
  it('passes when every case agrees', () => {
    const summary = summarize(outcomes(10));
    expect(summary).toMatchObject({
      classification: { correct: 10, total: 10 },
      alerts: { created: 5, total: 5 },
      mismatches: [],
      falseAlerts: [],
      passed: true,
    });
  });

  it('accepts exactly 99.9% and rejects anything lower', () => {
    const atTarget = outcomes(2_000);
    atTarget[0] = { ...atTarget[0], result: 'UNKNOWN' };
    atTarget[1] = { ...atTarget[1], result: 'UNKNOWN', alert: null };
    expect(summarize(atTarget)).toMatchObject({
      classification: { correct: 1_998, total: 2_000 },
      alerts: { created: 999, total: 1_000 },
      passed: true,
    });

    const belowTarget = [...atTarget];
    belowTarget[2] = { ...belowTarget[2], result: 'OUTSIDE' };
    expect(summarize(belowTarget)).toMatchObject({
      classification: { correct: 1_997, total: 2_000 },
      passed: false,
    });

    const missingAlerts = outcomes(2_000);
    missingAlerts[1] = { ...missingAlerts[1], alert: null };
    missingAlerts[3] = {
      ...missingAlerts[3],
      alert: { lat: 0, lon: 0.01, updatedAt: '2026-01-01T00:00:00.000Z' },
    };
    expect(summarize(missingAlerts)).toMatchObject({
      classification: { correct: 2_000, total: 2_000 },
      alerts: { created: 998, total: 1_000 },
      passed: false,
    });
  });

  it('lists every mismatch and every false alert', () => {
    const run = outcomes(6);
    run[0] = { ...run[0], result: 'UNKNOWN' };
    run[1] = { ...run[1], alert: null };
    run[2] = {
      ...run[2],
      alert: { lat: 0, lon: 0, updatedAt: reportedAt },
    };
    const summary = summarize(run);
    expect(summary.mismatches.map(({ item }) => item.index)).toEqual([1, 2]);
    expect(summary.falseAlerts.map(({ item }) => item.index)).toEqual([3]);
    expect(summary.passed).toBe(false);
  });

  it('prints the seed, the case mix, both rates, and each mismatch', () => {
    const run = outcomes(4);
    run[1] = { ...run[1], result: 'UNKNOWN', alert: null };
    const text = formatReport(4242, summarize(run));
    expect(text).toContain('Seed: 4242');
    expect(text).toContain('CIRCLE INSIDE: 2');
    expect(text).toContain('CIRCLE OUTSIDE: 2');
    expect(text).toContain(
      'REL-1 classification: 3/4 = 75.000% (target 99.9%) FAIL',
    );
    expect(text).toContain(
      'REL-2 alert creation: 1/2 = 50.000% (target 99.9%) FAIL',
    );
    expect(text).toContain(
      '#2 CIRCLE OUTSIDE expected OUTSIDE, observed UNKNOWN, alert none',
    );
    expect(text).toContain('"radiusMeters":100');
    expect(text).toContain('"lon":0.01');
    expect(text.trimEnd().endsWith('Seed: 4242')).toBe(true);
  });
});
