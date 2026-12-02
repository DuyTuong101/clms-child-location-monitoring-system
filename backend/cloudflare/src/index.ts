interface D1PreparedStatement {
  bind(...values: (string | number | null)[]): D1PreparedStatement;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

interface Env {
  DB: D1Database;
  WEBHOOK_SECRET?: string;
  READ_API_TOKEN?: string;
}

interface ArduinoValue {
  id?: string;
  name: string;
  value: unknown;
  updated_at: string;
}

interface ArduinoWebhook {
  event_id: string;
  device_id: string;
  thing_id: string;
  values: ArduinoValue[];
}

interface ReadingRow {
  id: number;
  event_id: string;
  device_id: string;
  thing_id: string;
  variable_id: string | null;
  name: string;
  value_json: string;
  updated_at: string;
  received_at: number;
}

const INSERT_READING = `
  INSERT INTO readings (
    event_id, device_id, thing_id, variable_id, name, value_json, updated_at, received_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(event_id, name) DO NOTHING
`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function normalizeWebhook(body: unknown): ArduinoWebhook | null {
  if (!isRecord(body) || !Array.isArray(body.values) || body.values.length > 1000) {
    return null;
  }

  if (
    !isNonEmptyString(body.event_id) ||
    !isNonEmptyString(body.device_id) ||
    !isNonEmptyString(body.thing_id)
  ) {
    return null;
  }

  const values: ArduinoValue[] = [];
  for (const candidate of body.values) {
    if (
      !isRecord(candidate) ||
      !Object.hasOwn(candidate, 'value') ||
      !isNonEmptyString(candidate.name) ||
      !isNonEmptyString(candidate.updated_at) ||
      Number.isNaN(Date.parse(candidate.updated_at))
    ) {
      return null;
    }

    if (candidate.id !== undefined && !isNonEmptyString(candidate.id)) {
      return null;
    }

    values.push({
      ...(typeof candidate.id === 'string' ? { id: candidate.id } : {}),
      name: candidate.name,
      value: candidate.value,
      updated_at: new Date(candidate.updated_at).toISOString(),
    });
  }

  return {
    event_id: body.event_id,
    device_id: body.device_id,
    thing_id: body.thing_id,
    values,
  };
}

function parseDateParameter(value: string | null): string | null | undefined {
  if (value === null) return undefined;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? null : new Date(timestamp).toISOString();
}

function parseIntegerParameter(
  value: string | null,
  fallback: number,
  minimum: number,
  maximum: number,
): number | null {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return null;

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : null;
}

function hasBearerToken(request: Request, token: string): boolean {
  return request.headers.get('authorization') === `Bearer ${token}`;
}

async function receiveWebhook(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.WEBHOOK_SECRET) {
    return jsonResponse({ error: 'Webhook endpoint is not configured' }, 503);
  }

  if (url.searchParams.get('key') !== env.WEBHOOK_SECRET) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > 1_000_000) {
    return jsonResponse({ error: 'Payload too large' }, 413);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: 'Request body must be valid JSON' }, 400);
  }

  const webhook = normalizeWebhook(payload);
  if (!webhook) {
    return jsonResponse({ error: 'Invalid Arduino webhook payload' }, 400);
  }

  if (webhook.values.length > 0) {
    const receivedAt = Date.now();
    const inserts = webhook.values.map((value) =>
      env.DB.prepare(INSERT_READING).bind(
        webhook.event_id,
        webhook.device_id,
        webhook.thing_id,
        value.id ?? null,
        value.name,
        JSON.stringify(value.value),
        value.updated_at,
        receivedAt,
      ),
    );
    await env.DB.batch(inserts);
  }

  return jsonResponse({ accepted: true, values_received: webhook.values.length });
}

async function listReadings(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.READ_API_TOKEN) {
    return jsonResponse({ error: 'Readings API is not configured' }, 503);
  }

  if (!hasBearerToken(request, env.READ_API_TOKEN)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const from = parseDateParameter(url.searchParams.get('from'));
  const to = parseDateParameter(url.searchParams.get('to'));
  const limit = parseIntegerParameter(url.searchParams.get('limit'), 100, 1, 500);
  const offset = parseIntegerParameter(url.searchParams.get('offset'), 0, 0, 1_000_000);
  if (from === null || to === null || limit === null || offset === null) {
    return jsonResponse({ error: 'Invalid readings query parameters' }, 400);
  }
  if (from && to && from > to) {
    return jsonResponse({ error: '"from" must be earlier than or equal to "to"' }, 400);
  }

  const filters: string[] = [];
  const values: (string | number)[] = [];
  for (const [parameter, column] of [
    ['device_id', 'device_id'],
    ['thing_id', 'thing_id'],
    ['name', 'name'],
  ] as const) {
    const value = url.searchParams.get(parameter);
    if (value !== null) {
      if (!isNonEmptyString(value)) {
        return jsonResponse({ error: `Invalid "${parameter}" filter` }, 400);
      }
      filters.push(`${column} = ?`);
      values.push(value);
    }
  }
  if (from) {
    filters.push('updated_at >= ?');
    values.push(from);
  }
  if (to) {
    filters.push('updated_at <= ?');
    values.push(to);
  }

  const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
  const query = `
    SELECT id, event_id, device_id, thing_id, variable_id, name, value_json, updated_at, received_at
    FROM readings
    ${where}
    ORDER BY updated_at DESC, id DESC
    LIMIT ? OFFSET ?
  `;
  values.push(limit + 1, offset);

  const result = await env.DB.prepare(query).bind(...values).all<ReadingRow>();
  const hasMore = result.results.length > limit;
  const readings = result.results.slice(0, limit).map((row) => ({
    id: row.id,
    event_id: row.event_id,
    device_id: row.device_id,
    thing_id: row.thing_id,
    variable_id: row.variable_id,
    name: row.name,
    value: JSON.parse(row.value_json) as unknown,
    updated_at: row.updated_at,
    received_at: new Date(row.received_at).toISOString(),
  }));

  return jsonResponse({
    readings,
    limit,
    offset,
    has_more: hasMore,
    next_offset: hasMore ? offset + limit : null,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/' && request.method === 'GET') {
      return jsonResponse({ status: 'ok' });
    }
    if (url.pathname === '/webhook/arduino' && request.method === 'POST') {
      return receiveWebhook(request, env, url);
    }
    if (url.pathname === '/readings' && request.method === 'GET') {
      return listReadings(request, env, url);
    }

    return jsonResponse({ error: 'Not found' }, 404);
  },
};
