import { Injectable } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { NodemailerError } from 'nodemailer/lib/errors';
import {
  EmailSender,
  type EmailMessage,
  type EmailOutcome,
} from './email-sender.js';
import { EmailSettings } from './email-settings.js';

const timeoutMs = 10_000;

@Injectable()
export class SmtpEmailSender extends EmailSender {
  private readonly transport;

  constructor(settings: EmailSettings) {
    super();
    const configuration = settings.configuration;
    this.transport = configuration
      ? createTransport(
          {
            url: configuration.smtpUrl,
            connectionTimeout: timeoutMs,
            greetingTimeout: timeoutMs,
            socketTimeout: timeoutMs,
            dnsTimeout: timeoutMs,
          },
          { from: configuration.from },
        )
      : null;
  }

  async send(message: EmailMessage): Promise<EmailOutcome> {
    if (!this.transport) {
      return 'FAILED';
    }
    try {
      await this.transport.sendMail(message);
      return 'SENT';
    } catch (error) {
      return (error as NodemailerError).permanent === true ? 'FAILED' : 'RETRY';
    }
  }
}
