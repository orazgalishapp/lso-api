import { Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import type { EmailMessage, EmailSender, SendResult } from './senders.js';

export interface SmtpOptions {
  host: string;
  port: number;
  /** true = TLS from the first byte (port 465). false = plain, upgraded with STARTTLS. */
  secure: boolean;
  /** Refuse to send if the server does not offer STARTTLS (always on in production). */
  requireTLS: boolean;
  user?: string;
  pass?: string;
  /** "UiLearn <no-reply@…>" */
  from: string;
}

/**
 * Real email over SMTP. Works with any provider (a Kazakh mail service in production; Mailpit locally).
 * Never logs the message text or the code — only a masked address and the provider's message id.
 */
export class SmtpEmailSender implements EmailSender {
  private readonly log = new Logger('Email');
  private readonly transport: Transporter;

  constructor(private readonly o: SmtpOptions) {
    this.transport = nodemailer.createTransport({
      host: o.host,
      port: o.port,
      secure: o.secure,
      requireTLS: o.requireTLS,
      ...(o.user ? { auth: { user: o.user, pass: o.pass ?? '' } } : {}),
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
  }

  async send(msg: EmailMessage): Promise<SendResult> {
    const info = await this.transport.sendMail({ from: this.o.from, to: msg.to, subject: msg.subject, text: msg.text });
    this.log.log(`sent to ${msg.to.slice(0, 2)}***@${msg.to.split('@')[1] ?? ''} (${info.messageId ?? 'no id'})`);
    return { providerMessageId: info.messageId ?? null, costTiyn: null };
  }

  close() {
    this.transport.close();
  }
}
