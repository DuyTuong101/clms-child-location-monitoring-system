import { base32Bytes, totp } from './totp.js';

const rfcKey = Buffer.from('12345678901234567890', 'ascii');

describe('Test TOTP helper', () => {
  it.each([
    [59, '94287082'],
    [1_111_111_109, '07081804'],
    [1_111_111_111, '14050471'],
    [1_234_567_890, '89005924'],
    [2_000_000_000, '69279037'],
    [20_000_000_000, '65353130'],
  ])('matches the RFC 6238 SHA-1 vector at %i s', (seconds, expected) => {
    expect(totp(rfcKey, seconds * 1_000, 8)).toBe(expected);
  });

  it('decodes base32 keys', () => {
    expect(base32Bytes('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')).toEqual(rfcKey);
  });
});
