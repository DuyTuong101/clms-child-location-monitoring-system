export type EmailMessage = { to: string; subject: string; text: string };

export type EmailOutcome = 'SENT' | 'RETRY' | 'FAILED';

export abstract class EmailSender {
  abstract send(message: EmailMessage): Promise<EmailOutcome>;
}
