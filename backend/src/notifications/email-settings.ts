import { Injectable } from '@nestjs/common';
import { z } from 'zod';

export type EmailConfiguration = {
  smtpUrl: string;
  from: string;
  websiteUrl: string;
};

const variables = {
  smtpUrl: 'CLMS_SMTP_URL',
  from: 'CLMS_EMAIL_FROM',
  websiteUrl: 'CLMS_WEBSITE_URL',
} as const;

function hasProtocol(value: string, protocols: string[]): boolean {
  return URL.canParse(value) && protocols.includes(new URL(value).protocol);
}

const checks: Record<keyof EmailConfiguration, (value: string) => boolean> = {
  smtpUrl: (value) => hasProtocol(value, ['smtp:', 'smtps:']),
  from: (value) => z.email().safeParse(value).success,
  websiteUrl: (value) =>
    hasProtocol(value, ['http:', 'https:']) &&
    new URL(value).origin === value.replace(/\/$/, ''),
};

function readConfiguration(): EmailConfiguration | null {
  const values = {
    smtpUrl: process.env[variables.smtpUrl]?.trim() ?? '',
    from: process.env[variables.from]?.trim() ?? '',
    websiteUrl: process.env[variables.websiteUrl]?.trim() ?? '',
  };
  if (Object.values(values).every((value) => value === '')) {
    return null;
  }
  for (const name of Object.keys(values) as Array<keyof EmailConfiguration>) {
    if (!checks[name](values[name])) {
      throw new Error(
        `${variables[name]} is missing or invalid. Set CLMS_SMTP_URL, CLMS_EMAIL_FROM, and CLMS_WEBSITE_URL together or none of them.`,
      );
    }
  }
  return { ...values, websiteUrl: new URL(values.websiteUrl).origin };
}

@Injectable()
export class EmailSettings {
  readonly configuration = readConfiguration();
}
