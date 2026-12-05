export type PushTarget = { endpoint: string; p256dh: string; auth: string };

export type PushMessage = {
  target: PushTarget;
  payload: string;
  topic: string;
};

export abstract class PushSender {
  abstract send(message: PushMessage): Promise<number>;
}

export async function attemptPush(
  sender: PushSender,
  message: PushMessage,
): Promise<number | undefined> {
  try {
    return await sender.send(message);
  } catch {
    return undefined;
  }
}

export function isSentStatus(status: number | undefined): boolean {
  return status !== undefined && status >= 200 && status <= 299;
}
