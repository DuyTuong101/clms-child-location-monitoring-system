export type PushTarget = { endpoint: string; p256dh: string; auth: string };

export type PushMessage = {
  target: PushTarget;
  payload: string;
  topic: string;
};

export abstract class PushSender {
  abstract send(message: PushMessage): Promise<number>;
}
