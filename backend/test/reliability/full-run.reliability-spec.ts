import { generateCases } from './generator.js';
import {
  type ReliabilityApp,
  runCases,
  startReliabilityApp,
  stopReliabilityApp,
} from './http-run.js';
import { formatReport, summarize } from './report.js';
import { readRunSettings } from './settings.js';

describe('Classification and alert reliability (full run)', () => {
  let context: ReliabilityApp | undefined;

  afterEach(async () => {
    await stopReliabilityApp(context);
  });

  it('meets REL-1 and REL-2 at 99.9% or better', async () => {
    const { seed, count } = readRunSettings(process.env);
    process.stdout.write(`Reliability run seed: ${seed}, cases: ${count}\n`);
    const cases = generateCases(seed, count);
    context = await startReliabilityApp();
    const outcomes = await runCases(context, cases, (finished) => {
      if (finished % 1_000 === 0) {
        process.stdout.write(`  ${finished}/${count} cases\n`);
      }
    });
    const summary = summarize(outcomes);
    process.stdout.write(formatReport(seed, summary));

    expect(summary.passed).toBe(true);
  });
});
