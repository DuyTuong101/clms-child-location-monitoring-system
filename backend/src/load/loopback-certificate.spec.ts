import { X509Certificate } from 'node:crypto';
import { createLoopbackCertificate } from './loopback-certificate.js';

describe('createLoopbackCertificate', () => {
  it.each([
    { name: 'a leading zero byte', serial: '0001' + 'ab'.repeat(14) },
    { name: 'several leading zero bytes', serial: '000000' + '7f'.repeat(13) },
    {
      name: 'a leading zero before a high byte',
      serial: '0080' + '11'.repeat(14),
    },
    { name: 'a high first byte', serial: 'ff' + '22'.repeat(15) },
    { name: 'only zero bytes', serial: '00'.repeat(16) },
  ])('issues a parseable certificate for a serial with $name', ({ serial }) => {
    const { certificatePem } = createLoopbackCertificate(
      Date.now(),
      Buffer.from(serial, 'hex'),
    );

    const certificate = new X509Certificate(certificatePem);

    expect(certificate.checkIP('127.0.0.1')).toBe('127.0.0.1');
    expect(certificate.serialNumber).toMatch(/^(?!00)[0-7][0-9A-F]{31}$/);
  });
});
