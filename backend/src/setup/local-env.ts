import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { generateVAPIDKeys } from 'web-push';

export const simulatedDeviceId = 'simulated-phone';
const pushSubject = 'mailto:clms-local@example.test';
const pushVariables = [
  'CLMS_WEB_PUSH_PUBLIC_KEY',
  'CLMS_WEB_PUSH_PRIVATE_KEY',
  'CLMS_WEB_PUSH_SUBJECT',
] as const;

function secret(): string {
  return randomBytes(32).toString('base64url');
}

function readValue(lines: string[], name: string): string | undefined {
  const line = lines.find((candidate) => candidate.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim();
}

export function prepareLocalEnv(
  examplePath: string,
  envPath: string,
): string[] {
  const text = existsSync(envPath)
    ? readFileSync(envPath, 'utf8')
    : readFileSync(examplePath, 'utf8');
  const lines = text.split(/\r?\n/);
  const pushIsUnset = pushVariables.every((name) => !readValue(lines, name));
  const pushKeys = pushIsUnset ? generateVAPIDKeys() : undefined;
  const defaults: Record<string, () => string> = {
    CLMS_MFA_ENCRYPTION_KEY: secret,
    CLMS_ARDUINO_WEBHOOK_TOKEN: secret,
    CLMS_ARDUINO_WEBHOOK_DEVICE_ID: () => simulatedDeviceId,
    ...(pushKeys && {
      CLMS_WEB_PUSH_PUBLIC_KEY: () => pushKeys.publicKey,
      CLMS_WEB_PUSH_PRIVATE_KEY: () => pushKeys.privateKey,
      CLMS_WEB_PUSH_SUBJECT: () => pushSubject,
    }),
  };
  const filled: string[] = [];
  const updated = lines.map((line) => {
    const name = line.slice(0, line.indexOf('='));
    const create = defaults[name];
    if (!line.includes('=') || !create || readValue([line], name)) {
      return line;
    }
    filled.push(name);
    return `${name}=${create()}`;
  });
  if (filled.length > 0 || !existsSync(envPath)) {
    writeFileSync(envPath, updated.join('\n'));
  }
  return filled;
}
