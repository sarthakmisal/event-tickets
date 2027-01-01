import nodemailer from 'nodemailer';
import type { Env } from '../../config/env';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  /** Referenced from the HTML as cid:<id>. */
  cid: string;
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: MailAttachment[];
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Sends through the account in .env (Gmail: an app password). Null until both values are set. */
export function createMailer(env: Env): Mailer | null {
  if (!env.SMTP_USER || !env.SMTP_PASSWORD) return null;
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    requireTLS: env.SMTP_PORT !== 465,
    // Google shows app passwords in groups of four; the spaces are not part of it.
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD.replace(/\s/g, '') },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  const from = { name: env.BUSINESS_NAME ?? 'Event Tickets', address: env.SMTP_USER };
  return {
    async send({ attachments, ...mail }) {
      await transport.sendMail({
        from,
        ...mail,
        attachments: attachments?.map((a) => ({ ...a, contentDisposition: 'inline' as const })),
      });
    },
  };
}
