import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

export type LoopbackCertificate = {
  certificatePem: string;
  privateKeyPem: string;
};

const loopbackAddress = '127.0.0.1';
const validityMs = 24 * 60 * 60 * 1_000;
const ecdsaWithSha256 = '1.2.840.10045.4.3.2';
const commonName = '2.5.4.3';
const subjectAltName = '2.5.29.17';
const basicConstraints = '2.5.29.19';

function encodeLength(length: number): Buffer {
  if (length < 0x80) {
    return Buffer.from([length]);
  }
  const bytes: number[] = [];
  for (let remaining = length; remaining > 0; remaining >>= 8) {
    bytes.unshift(remaining & 0xff);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function element(tag: number, ...content: Buffer[]): Buffer {
  const body = Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), encodeLength(body.length), body]);
}

const sequence = (...content: Buffer[]) => element(0x30, ...content);
const set = (...content: Buffer[]) => element(0x31, ...content);
const octets = (...content: Buffer[]) => element(0x04, ...content);
const trueValue = element(0x01, Buffer.from([0xff]));

function integer(bytes: Buffer): Buffer {
  return element(
    0x02,
    bytes[0] & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes,
  );
}

function base128(value: number): number[] {
  const bytes = [value & 0x7f];
  for (let remaining = value >> 7; remaining > 0; remaining >>= 7) {
    bytes.unshift(0x80 | (remaining & 0x7f));
  }
  return bytes;
}

function objectId(dotted: string): Buffer {
  const [first, second, ...rest] = dotted.split('.').map(Number);
  return element(
    0x06,
    Buffer.from([first * 40 + second, ...rest.flatMap(base128)]),
  );
}

function utcTime(time: number): Buffer {
  const text = new Date(time).toISOString().replace(/[-:T]/g, '').slice(2, 14);
  return element(0x17, Buffer.from(`${text}Z`, 'ascii'));
}

function pem(label: string, der: Buffer): string {
  const lines = der.toString('base64').match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

export function createLoopbackCertificate(
  now = Date.now(),
  serial = randomBytes(16),
): LoopbackCertificate {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const signatureAlgorithm = sequence(objectId(ecdsaWithSha256));
  const name = sequence(
    set(
      sequence(
        objectId(commonName),
        element(0x0c, Buffer.from(loopbackAddress, 'ascii')),
      ),
    ),
  );
  const serialNumber = Buffer.from(serial);
  serialNumber[0] = (serialNumber[0] & 0x7f) | 0x01;
  const addressBytes = Buffer.from(loopbackAddress.split('.').map(Number));
  const extensions = element(
    0xa3,
    sequence(
      sequence(
        objectId(subjectAltName),
        octets(sequence(element(0x87, addressBytes))),
      ),
      sequence(
        objectId(basicConstraints),
        trueValue,
        octets(sequence(trueValue)),
      ),
    ),
  );
  const toBeSigned = sequence(
    element(0xa0, integer(Buffer.from([2]))),
    integer(serialNumber),
    signatureAlgorithm,
    name,
    sequence(utcTime(now - validityMs), utcTime(now + validityMs)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensions,
  );
  const signature = sign('sha256', toBeSigned, privateKey);
  const certificate = sequence(
    toBeSigned,
    signatureAlgorithm,
    element(0x03, Buffer.from([0]), signature),
  );
  return {
    certificatePem: pem('CERTIFICATE', certificate),
    privateKeyPem: privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString(),
  };
}
