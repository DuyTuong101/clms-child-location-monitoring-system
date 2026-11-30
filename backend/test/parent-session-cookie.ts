import type { Response } from 'supertest';

export const sessionName = '__Host-clms-session';

export function readSessionCookie(response: Response): string {
  const headers: unknown = response.headers['set-cookie'];
  const header = Array.isArray(headers)
    ? headers.find(
        (value: unknown): value is string =>
          typeof value === 'string' && value.startsWith(`${sessionName}=`),
      )
    : undefined;
  if (!header) {
    throw new Error('The response did not set the session cookie.');
  }
  return header;
}
