import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base64urlBytes } from '../notifications/base64url.js';
import { prepareLocalEnv, simulatedDeviceId } from './local-env.js';

const example = [
  'PORT=3000',
  'CLMS_MFA_ENCRYPTION_KEY=',
  'CLMS_WEB_PUSH_PUBLIC_KEY=',
  'CLMS_WEB_PUSH_PRIVATE_KEY=',
  'CLMS_WEB_PUSH_SUBJECT=',
  'CLMS_SMTP_URL=',
  'CLMS_ARDUINO_WEBHOOK_TOKEN=',
  'CLMS_ARDUINO_WEBHOOK_DEVICE_ID=',
  '',
].join('\n');

function parse(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((line) => line.includes('='))
      .map((line) => {
        const index = line.indexOf('=');
        return [line.slice(0, index), line.slice(index + 1)];
      }),
  );
}

describe('prepareLocalEnv', () => {
  let directory: string;
  let examplePath: string;
  let envPath: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'clms-local-env-'));
    examplePath = join(directory, '.env.example');
    envPath = join(directory, '.env');
    writeFileSync(examplePath, example);
  });

  afterEach(() => {
    rmSync(directory, { force: true, recursive: true });
  });

  it('copies the example and fills every local secret, leaving email off', () => {
    const filled = prepareLocalEnv(examplePath, envPath);

    const values = parse(readFileSync(envPath, 'utf8'));
    expect(values.PORT).toBe('3000');
    expect(base64urlBytes(values.CLMS_MFA_ENCRYPTION_KEY)?.length).toBe(32);
    expect(values.CLMS_ARDUINO_WEBHOOK_TOKEN).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(values.CLMS_ARDUINO_WEBHOOK_TOKEN).not.toBe(
      values.CLMS_MFA_ENCRYPTION_KEY,
    );
    expect(values.CLMS_ARDUINO_WEBHOOK_DEVICE_ID).toBe(simulatedDeviceId);
    expect(base64urlBytes(values.CLMS_WEB_PUSH_PUBLIC_KEY)?.length).toBe(65);
    expect(base64urlBytes(values.CLMS_WEB_PUSH_PRIVATE_KEY)?.length).toBe(32);
    expect(values.CLMS_WEB_PUSH_SUBJECT).toMatch(/^mailto:.+/);
    expect(values.CLMS_SMTP_URL).toBe('');
    expect(filled).toEqual([
      'CLMS_MFA_ENCRYPTION_KEY',
      'CLMS_WEB_PUSH_PUBLIC_KEY',
      'CLMS_WEB_PUSH_PRIVATE_KEY',
      'CLMS_WEB_PUSH_SUBJECT',
      'CLMS_ARDUINO_WEBHOOK_TOKEN',
      'CLMS_ARDUINO_WEBHOOK_DEVICE_ID',
    ]);
  });

  it('keeps every value already set and changes nothing on a second run', () => {
    writeFileSync(
      envPath,
      example
        .replace('CLMS_MFA_ENCRYPTION_KEY=', 'CLMS_MFA_ENCRYPTION_KEY=kept-key')
        .replace(
          'CLMS_ARDUINO_WEBHOOK_DEVICE_ID=',
          'CLMS_ARDUINO_WEBHOOK_DEVICE_ID=my-phone',
        ),
    );

    prepareLocalEnv(examplePath, envPath);
    const first = readFileSync(envPath, 'utf8');
    const second = prepareLocalEnv(examplePath, envPath);

    const values = parse(first);
    expect(values.CLMS_MFA_ENCRYPTION_KEY).toBe('kept-key');
    expect(values.CLMS_ARDUINO_WEBHOOK_DEVICE_ID).toBe('my-phone');
    expect(second).toEqual([]);
    expect(readFileSync(envPath, 'utf8')).toBe(first);
  });

  it('leaves push off when any push variable is already set', () => {
    writeFileSync(
      envPath,
      example.replace(
        'CLMS_WEB_PUSH_SUBJECT=',
        'CLMS_WEB_PUSH_SUBJECT=mailto:me@example.test',
      ),
    );

    const filled = prepareLocalEnv(examplePath, envPath);

    const values = parse(readFileSync(envPath, 'utf8'));
    expect(values.CLMS_WEB_PUSH_PUBLIC_KEY).toBe('');
    expect(values.CLMS_WEB_PUSH_SUBJECT).toBe('mailto:me@example.test');
    expect(filled).not.toContain('CLMS_WEB_PUSH_PUBLIC_KEY');
  });
});
