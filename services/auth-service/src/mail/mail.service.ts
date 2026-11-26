import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { Transporter } from 'nodemailer';

@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transporter?: Transporter;
  private from = 'NexusCampus <no-reply@nexuscampus.local>';

  onModuleInit() {
    const host = process.env.SMTP_HOST?.trim();
    const port = Number(process.env.SMTP_PORT ?? 1025);
    this.from = process.env.MAIL_FROM?.trim() || this.from;

    if (!host) {
      this.logger.warn('SMTP_HOST not set: outgoing mail is disabled');
      return;
    }

    const user =   process.env.SMTP_USER?.trim();
    const pass =   process.env.SMTP_PASS ?? '';
    const secure = process.env.SMTP_SECURE === 'true';

    this.transporter = createTransport({
      host,
      port,
      secure,
      ...(user ? { auth: { user, pass } } : {}),
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
    });
    this.logger.log(
      `mail transport ready (smtp://${host}:${port}, secure=${secure}, auth=${Boolean(user)})`,
    );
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
