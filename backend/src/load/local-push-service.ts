import { once } from 'node:events';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { loadHost } from './load-backend.js';
import type { LoopbackCertificate } from './loopback-certificate.js';

export type PushReceipt = {
  endpoint: string;
  topic: string | undefined;
  receivedAt: number;
};

export type LocalPushService = {
  endpointFor(name: string): string;
  receipts(): PushReceipt[];
  unknownRequests(): number;
  stop(): Promise<void>;
};

export type PushAnswer = (endpoint: string) => number;

const acceptedStatus = 201;
const endpointPath = '/push/';

export async function startLocalPushService(
  certificate: LoopbackCertificate,
  answer: PushAnswer = () => acceptedStatus,
): Promise<LocalPushService> {
  const endpoints = new Set<string>();
  const receipts: PushReceipt[] = [];
  let unknown = 0;
  let origin = '';
  const server = createServer(
    { cert: certificate.certificatePem, key: certificate.privateKeyPem },
    (request, response) => {
      const receivedAt = performance.now();
      const endpoint = `${origin}${request.url ?? ''}`;
      request.resume();
      request.on('end', () => {
        if (request.method !== 'POST' || !endpoints.has(endpoint)) {
          unknown += 1;
          response.writeHead(404).end();
          return;
        }
        const topic = request.headers.topic;
        receipts.push({
          endpoint,
          topic: Array.isArray(topic) ? topic[0] : topic,
          receivedAt,
        });
        response.writeHead(answer(endpoint)).end();
      });
    },
  );
  server.listen(0, loadHost);
  await once(server, 'listening');
  origin = `https://${loadHost}:${(server.address() as AddressInfo).port}`;
  return {
    endpointFor(name) {
      const endpoint = `${origin}${endpointPath}${encodeURIComponent(name)}`;
      endpoints.add(endpoint);
      return endpoint;
    },
    receipts: () => [...receipts],
    unknownRequests: () => unknown,
    async stop() {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}
