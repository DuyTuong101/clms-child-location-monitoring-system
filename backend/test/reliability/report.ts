import type { ReliabilityCase } from './generator.js';

export type ObservedAlert = { lat: number; lon: number; updatedAt: string };

export type CaseOutcome = {
  item: ReliabilityCase;
  reportedAt: string;
  result: 'INSIDE' | 'OUTSIDE' | 'UNKNOWN' | null;
  alert: ObservedAlert | null;
};

export type Summary = {
  outcomes: CaseOutcome[];
  classification: { correct: number; total: number };
  alerts: { created: number; total: number };
  mismatches: CaseOutcome[];
  falseAlerts: CaseOutcome[];
  passed: boolean;
};

const targetPerMille = 999;

function alertMatches({ item, reportedAt, alert }: CaseOutcome): boolean {
  return (
    alert !== null &&
    alert.lat === item.position.lat &&
    alert.lon === item.position.lon &&
    alert.updatedAt === reportedAt
  );
}

function meetsTarget(passing: number, total: number): boolean {
  return total > 0 && passing * 1_000 >= total * targetPerMille;
}

export function summarize(outcomes: CaseOutcome[]): Summary {
  const classified = outcomes.filter(
    (outcome) => outcome.result === outcome.item.expected,
  );
  const outsideEvents = outcomes.filter(
    ({ item }) => item.expected === 'OUTSIDE',
  );
  const created = outsideEvents.filter(alertMatches);
  const mismatches = outcomes.filter(
    (outcome) =>
      outcome.result !== outcome.item.expected ||
      (outcome.item.expected === 'OUTSIDE' && !alertMatches(outcome)),
  );
  const falseAlerts = outcomes.filter(
    ({ item, alert }) => item.expected === 'INSIDE' && alert !== null,
  );
  return {
    outcomes,
    classification: { correct: classified.length, total: outcomes.length },
    alerts: { created: created.length, total: outsideEvents.length },
    mismatches,
    falseAlerts,
    passed:
      meetsTarget(classified.length, outcomes.length) &&
      meetsTarget(created.length, outsideEvents.length),
  };
}

function rateLine(label: string, passing: number, total: number): string {
  const percent = total > 0 ? ((passing / total) * 100).toFixed(3) : '0.000';
  const verdict = meetsTarget(passing, total) ? 'PASS' : 'FAIL';
  return `${label}: ${passing}/${total} = ${percent}% (target 99.9%) ${verdict}`;
}

function caseLine({ item, result, alert }: CaseOutcome): string {
  const observedAlert = alert
    ? `${alert.lat},${alert.lon} at ${alert.updatedAt}`
    : 'none';
  return [
    `  #${item.index} ${item.shape.type} ${item.category} expected ${item.expected}`,
    `observed ${String(result)}`,
    `alert ${observedAlert}`,
    `geofence ${JSON.stringify(item.shape)}`,
    `position ${JSON.stringify(item.position)}`,
  ].join(', ');
}

export function formatReport(seed: number, summary: Summary): string {
  const mix = new Map<string, number>();
  for (const { item } of summary.outcomes) {
    const key = `${item.shape.type} ${item.category}`;
    mix.set(key, (mix.get(key) ?? 0) + 1);
  }
  const antimeridian = summary.outcomes.filter(
    ({ item }) => item.antimeridian,
  ).length;
  return [
    'CLMS reliability run (SCRUM-28)',
    `Seed: ${seed}`,
    `Cases: ${summary.outcomes.length}, crossing the 180° meridian: ${antimeridian}`,
    ...[...mix].map(([key, count]) => `  ${key}: ${count}`),
    rateLine(
      'REL-1 classification',
      summary.classification.correct,
      summary.classification.total,
    ),
    rateLine(
      'REL-2 alert creation',
      summary.alerts.created,
      summary.alerts.total,
    ),
    `Mismatches: ${summary.mismatches.length}`,
    ...summary.mismatches.map(caseLine),
    `False alerts: ${summary.falseAlerts.length}`,
    ...summary.falseAlerts.map(caseLine),
    `Result: ${summary.passed ? 'PASS' : 'FAIL'}`,
    `Seed: ${seed}`,
    '',
  ].join('\n');
}
