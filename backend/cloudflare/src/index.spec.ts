import worker from './index.js';

class MockStatement {
  private values: (string | number | null)[] = [];

  constructor(
    private readonly database: MockDatabase,
    private readonly query: string,
  ) {}

  bind(...values: (string | number | null)[]): MockStatement {
    this.values = values;
    return this;
  }

  async all<T>(): Promise<{ results: T[] }> {
    this.database.lastQuery = this.query;
    this.database.lastQueryValues = this.values;
    return { results: this.database.readings as T[] };
  }

  async run(): Promise<unknown> {
    return {};
  }

  getBoundValues(): (string | number | null)[] {
    return this.values;
  }
}

class MockDatabase {
  readings: Record<string, unknown>[] = [];
  lastQuery = '';
  lastQueryValues: (string | number | null)[] = [];

  prepare(query: string): MockStatement {
    return new MockStatement(this, query);
  }

  async batch(statements: MockStatement[]): Promise<unknown[]> {
    for (const statement of statements) {
      const [
        eventId,
        deviceId,
        thingId,
        variableId,
        name,
        valueJson,
        updatedAt,
        receivedAt,
      ] = statement.getBoundValues();
      const duplicate = this.readings.some(
        (reading) => reading.event_id === eventId && reading.name === name,
      );
      if (!duplicate) {
        this.readings.push({
          id: this.readings.length + 1,
          event_id: eventId,
          device_id: deviceId,
          thing_id: thingId,
          variable_id: variableId,
          name,
          value_json: valueJson,
          updated_at: updatedAt,
          received_at: receivedAt,
        });
      }
    }
    return [];
  }
}

const env = () => ({
  DB: new MockDatabase(),
  WEBHOOK_SECRET: 'test-webhook-secret',
  READ_API_TOKEN: 'test-api-token',
});

function webhookRequest(payload: unknown, key = 'test-webhook-secret'): Request {
  return new Request(`https://example.test/webhook/arduino?key=${key}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

describe('Cloudflare Arduino webhook worker', () => {
  it('rejects webhook requests without the configured secret', async () => {
    const bindings = env();
    const response = await worker.fetch(
      webhookRequest({ values: [] }, 'wrong-secret'),
      bindings,
    );

    expect(response.status).toBe(401);
    expect(bindings.DB.readings).toHaveLength(0);
  });

  it('stores valid readings and ignores retried events', async () => {
    const bindings = env();
    const payload = {
      event_id: 'event-1',
      device_id: 'device-1',
      thing_id: 'thing-1',
      values: [
        {
          id: 'variable-1',
          name: 'temperature',
          value: 25.5,
          updated_at: '2026-11-30T12:00:00Z',
        },
      ],
    };

    const first = await worker.fetch(webhookRequest(payload), bindings);
    const retry = await worker.fetch(webhookRequest(payload), bindings);

    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ accepted: true, values_received: 1 });
    expect(retry.status).toBe(200);
    expect(bindings.DB.readings).toHaveLength(1);
  });

  it('rejects malformed values without writing them', async () => {
    const bindings = env();
    const response = await worker.fetch(
      webhookRequest({
        event_id: 'event-1',
        device_id: 'device-1',
        thing_id: 'thing-1',
        values: [{ name: 'temperature', value: 25.5, updated_at: 'not-a-date' }],
      }),
      bindings,
    );

    expect(response.status).toBe(400);
    expect(bindings.DB.readings).toHaveLength(0);
  });

  it('protects the readings API and parameterizes query filters', async () => {
    const bindings = env();
    const unauthorized = await worker.fetch(
      new Request('https://example.test/readings'),
      bindings,
    );
    expect(unauthorized.status).toBe(401);

    const response = await worker.fetch(
      new Request(
        'https://example.test/readings?device_id=device-1&name=temperature&limit=10',
        { headers: { authorization: 'Bearer test-api-token' } },
      ),
      bindings,
    );

    expect(response.status).toBe(200);
    expect(bindings.DB.lastQuery).toContain('device_id = ? AND name = ?');
    expect(bindings.DB.lastQueryValues).toEqual(['device-1', 'temperature', 11, 0]);
  });
});
