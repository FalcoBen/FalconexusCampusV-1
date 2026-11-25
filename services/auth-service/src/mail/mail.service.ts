import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { Transporter } from 'nodemailer';

/**
 * Minimal SMTP sender.
 *
 * We use Nodemailer directly instead of @nestjs/mail: the first-party package is
 * still 0.0.x, and Nodemailer is a thin, provider-agnostic client. The same code
 * talks to Mailpit in dev and to Gmail/Brevo in production by changing env only.
 *
 * Delivery is intentionally fire-and-forget from the caller's point of view:
 * signup must NOT fail because the mail server is down. Every send is wrapped in
 * try/catch and only logged; the user always has a "resend" button.
 */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transporter?: Transporter;
  private from = 'NexusCampus <no-reply@nexuscampus.local>';

  constructor() {}

  onModuleInit() {
    // const host = this.config.get<string>('SMTP_HOST')?.trim();
    // const port = Number(this.config.get<string>('SMTP_PORT') ?? 1025);
    const host = process.env.SMTP_HOST?.trim();
    const port = process.env.SMTP_PORT ?? 1025;
    this.from = process.env.MAIL_FROM?.trim() || this.from;

    if (!host) {
      this.logger.warn('SMTP_HOST not set: outgoing mail is disabled');
      return;
    }

    const user =   process.env.SMTP_USER?.trim()!;
    const pass =   process.env.SMTP_PASS ?? '';
    const secure = process.env.SMTP_SECURE === 'true';
    const requireTls = !secure && process.env.SMTP_REQUIRE_TLS === 'true';

    this.transporter = createTransport({
      host,
      port,
      // 465 uses implicit TLS; 587/1025 start in plaintext and optionally
      // upgrade with STARTTLS. Mailpit accepts both without credentials, while
      // a remote relay (Gmail, Brevo, etc.) needs the credentials below.
      secure,
      requireTLS: requireTls,
      ...(user ? { auth: { user, pass } } : {}),
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
    }as any);
    this.logger.log(
      `mail transport ready (smtp://${host}:${port}, secure=${secure}, auth=${Boolean(user)})`,
    );
  }

  get enabled(): boolean {
    return Boolean(this.transporter);
  }

  async send(options: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<boolean> {
    if (!this.transporter) {
      this.logger.warn(`mail skipped (no transport): "${options.subject}"`);
      return false;
    }
    try {
      await this.transporter.sendMail({
        from: this.from,
        to: options.to,
        subject: options.subject,
        html: options.html,
        text: options.text,
      });
      return true;
    } catch (err) {
      this.logger.error(
        `failed to send "${options.subject}" to ${options.to}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }
}
