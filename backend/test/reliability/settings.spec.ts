import { readRunSettings } from './settings.js';

describe('reliability run settings', () => {
  it('defaults to 10,000 cases and draws a seed when none is given', () => {
    const settings = readRunSettings({});
    expect(settings.count).toBe(10_000);
    expect(Number.isInteger(settings.seed)).toBe(true);
    expect(settings.seed).toBeGreaterThanOrEqual(0);
    expect(settings.seed).toBeLessThan(2 ** 32);
  });

  it('reads the seed and case count from the environment', () => {
    expect(
      readRunSettings({
        CLMS_RELIABILITY_SEED: '4294967295',
        CLMS_RELIABILITY_CASES: '12000',
      }),
    ).toEqual({ seed: 4_294_967_295, count: 12_000 });
    expect(readRunSettings({ CLMS_RELIABILITY_SEED: '0' }).seed).toBe(0);
  });

  it.each([
    ['CLMS_RELIABILITY_SEED', ''],
    ['CLMS_RELIABILITY_SEED', '-1'],
    ['CLMS_RELIABILITY_SEED', '4294967296'],
    ['CLMS_RELIABILITY_SEED', '01'],
    ['CLMS_RELIABILITY_SEED', 'seed'],
    ['CLMS_RELIABILITY_CASES', '0'],
    ['CLMS_RELIABILITY_CASES', '2.5'],
    ['CLMS_RELIABILITY_CASES', '1e4'],
  ])('rejects %s=%j', (name, value) => {
    expect(() => readRunSettings({ [name]: value })).toThrow(`${name} must be`);
  });
});
