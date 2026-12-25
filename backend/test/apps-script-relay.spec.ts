import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(
  new URL('../apps-script/Code.gs', import.meta.url),
  'utf8',
);
const ingressKey = 'test-ingress-key';
const receiverUrl = `https://api.example.test/webhooks/arduino/gps/${'a'.repeat(43)}`;
const spreadsheetId = 'test-spreadsheet';

type RelayResponse = {
  text: string;
  mimeType?: string;
  setMimeType(mimeType: string): RelayResponse;
};

type RelayResult = {
  status: string;
  spreadsheet: string;
  application: string;
  applicationHttpStatus?: number;
  error?: string;
};

function createRelay(
  options: { sheetFails?: boolean; responseStatus?: number } = {},
) {
  const rows: unknown[][] = [];
  const fetchCalls: { url: string; options: Record<string, unknown> }[] = [];
  const executionLogs: string[] = [];
  const properties = new Map([
    ['ARDUINO_WEBHOOK_KEY', ingressKey],
    ['CLMS_RECEIVER_URL', receiverUrl],
    ['CLMS_SPREADSHEET_ID', spreadsheetId],
  ]);
  const sheet = {
    getLastRow: () => rows.length,
    getRange: () => ({
      setValues: (newRows: unknown[][]) => {
        if (options.sheetFails) {
          throw new Error('Sheet unavailable');
        }
        rows.push(...newRows);
      },
    }),
  };
  const context: Record<string, unknown> = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key: string) => properties.get(key) ?? null,
      }),
    },
    SpreadsheetApp: {
      openById: (id: string) => ({
        getSheetByName: (name: string) =>
          id === spreadsheetId && name === 'Gps' ? sheet : null,
      }),
      flush: () => {},
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        releaseLock: () => {},
      }),
    },
    UrlFetchApp: {
      fetch: (url: string, fetchOptions: Record<string, unknown>) => {
        fetchCalls.push({ url, options: fetchOptions });
        return { getResponseCode: () => options.responseStatus ?? 200 };
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string): RelayResponse => ({
        text,
        setMimeType(mimeType: string) {
          this.mimeType = mimeType;
          return this;
        },
      }),
    },
    console: {
      error: () => {},
      log: (message: string) => executionLogs.push(message),
    },
  };

  runInNewContext(script, context);

  return {
    rows,
    fetchCalls,
    executionLogs,
    doPost: context.doPost as (event: unknown) => RelayResponse,
  };
}

function request(key = ingressKey) {
  return {
    parameter: { key },
    postData: {
      type: 'application/json',
      contents: JSON.stringify({
        event_id: 'event-1',
        thing_id: 'thing-1',
        values: [
          {
            name: 'Gps',
            value: { lat: 12.5, lon: 98.5 },
            updated_at: '2026-01-01T00:00:00.000Z',
          },
          {
            name: 'Battery',
            value: 95,
            updated_at: '2026-01-01T00:00:00.000Z',
          },
        ],
      }),
    },
  };
}

describe('Apps Script Arduino relay', () => {
  it('writes each variable to the sheet and forwards the original payload', () => {
    const relay = createRelay();

    const response = relay.doPost(request());
    const result = JSON.parse(response.text) as RelayResult;

    expect(result).toEqual({
      status: 'success',
      spreadsheet: 'written',
      application: 'forwarded',
      applicationHttpStatus: 200,
    });
    expect(relay.executionLogs).toEqual([JSON.stringify(result)]);
    expect(relay.rows).toHaveLength(2);
    expect(Date.parse(String(relay.rows[0][0]))).toBeGreaterThan(0);
    expect(relay.rows[0][0]).toBe(relay.rows[1][0]);
    expect(relay.rows[0].slice(1)).toEqual([
      'Gps',
      'thing-1',
      '{"lat":12.5,"lon":98.5}',
    ]);
    expect(relay.rows[1].slice(1)).toEqual(['Battery', 'thing-1', 95]);
    expect(relay.fetchCalls).toHaveLength(1);
    expect(relay.fetchCalls[0].url).toBe(receiverUrl);
    expect(relay.fetchCalls[0].options.payload).toBe(
      request().postData.contents,
    );
  });

  it('forwards to the app even when spreadsheet logging fails', () => {
    const relay = createRelay({ sheetFails: true });

    const result = JSON.parse(relay.doPost(request()).text) as RelayResult;

    expect(result).toMatchObject({
      status: 'partial_failure',
      spreadsheet: 'failed',
      application: 'forwarded',
    });
    expect(relay.fetchCalls).toHaveLength(1);
  });

  it('reports an application rejection while retaining the spreadsheet rows', () => {
    const relay = createRelay({ responseStatus: 503 });

    const result = JSON.parse(relay.doPost(request()).text) as RelayResult;

    expect(result).toMatchObject({
      status: 'partial_failure',
      spreadsheet: 'written',
      application: 'rejected',
      applicationHttpStatus: 503,
    });
    expect(relay.rows).toHaveLength(2);
  });

  it('rejects requests with the wrong ingress key before either write', () => {
    const relay = createRelay();

    const result = JSON.parse(
      relay.doPost(request('wrong-key')).text,
    ) as RelayResult;

    expect(result).toMatchObject({
      status: 'error',
      spreadsheet: 'not_written',
      application: 'not_forwarded',
    });
    expect(relay.rows).toHaveLength(0);
    expect(relay.fetchCalls).toHaveLength(0);
  });
});
