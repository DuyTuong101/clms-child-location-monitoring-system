import { Injectable } from '@nestjs/common';
import { base64urlBytes } from './base64url.js';

export type WebPushKeys = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

const variables = {
  publicKey: 'CLMS_WEB_PUSH_PUBLIC_KEY',
  privateKey: 'CLMS_WEB_PUSH_PRIVATE_KEY',
  subject: 'CLMS_WEB_PUSH_SUBJECT',
} as const;

function validSubject(value: string): boolean {
  if (value.startsWith('mailto:')) {
    return value.length > 'mailto:'.length;
  }
  return URL.canParse(value) && new URL(value).protocol === 'https:';
}

const checks: Record<keyof WebPushKeys, (value: string) => boolean> = {
  publicKey: (value) => {
    const bytes = base64urlBytes(value);
    return bytes?.length === 65 && bytes[0] === 4;
  },
  privateKey: (value) => base64urlBytes(value)?.length === 32,
  subject: validSubject,
};

function readKeys(): WebPushKeys | null {
  const values = {
    publicKey: process.env[variables.publicKey]?.trim() ?? '',
    privateKey: process.env[variables.privateKey]?.trim() ?? '',
    subject: process.env[variables.subject]?.trim() ?? '',
  };
  if (Object.values(values).every((value) => value === '')) {
    return null;
  }
  for (const name of Object.keys(values) as Array<keyof WebPushKeys>) {
    if (!checks[name](values[name])) {
      throw new Error(
        `${variables[name]} is missing or invalid. Set all three CLMS_WEB_PUSH variables or none.`,
      );
    }
  }
  return values;
}

@Injectable()
export class WebPushSettings {
  readonly keys = readKeys();
}
