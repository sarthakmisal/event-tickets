import type { Mail } from './mailer';

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const page = (body: string) =>
  `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#231019;line-height:1.5">${body}</div>`;
const button = (link: string, label: string) =>
  `<p><a href="${escape(link)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#5e1130;color:#ffffff;text-decoration:none">${escape(label)}</a></p>`;

export interface TicketMailInput {
  to: string;
  customerName: string;
  eventTitle: string;
  link: string;
  tickets: { code: string; label: string; png: Buffer }[];
}

/** The tickets with their QR codes. Date and venue stay on the link, which is always up to date. */
export function ticketMail(input: TicketMailInput): Mail {
  const { to, customerName, eventTitle, link, tickets } = input;
  return {
    to,
    subject: `Your tickets for ${eventTitle}`,
    text: `Hi ${customerName},\n\nYour tickets for ${eventTitle}, with the latest date and venue:\n${link}\n\n${tickets
      .map((t) => `${t.label}: ${t.code}`)
      .join('\n')}\n\nShow the QR at the gate.`,
    html: page(
      `<p>Hi ${escape(customerName)},</p><p>Here are your tickets for <b>${escape(eventTitle)}</b>. Show the QR at the gate.</p>${button(link, 'See date, venue and tickets')}${tickets
        .map(
          (t) =>
            `<div style="margin:20px 0;padding:16px;border:1px solid #d6c5cc;border-radius:8px;text-align:center"><img src="cid:${t.code}" width="200" height="200" alt="Ticket QR ${t.code}"><div><b>${escape(t.label)}</b></div><div style="font-family:monospace">${t.code}</div></div>`,
        )
        .join('')}`,
    ),
    attachments: tickets.map((t) => ({
      filename: `ticket-${t.code}.png`,
      content: t.png,
      cid: t.code,
    })),
  };
}

export const passwordMail = (to: string, name: string, link: string, minutes: number): Mail => ({
  to,
  subject: 'Set a new password',
  text: `Hi ${name},\n\nOpen this link to set a new password. It works once, for ${minutes} minutes:\n${link}\n\nIf you did not ask for this, ignore this email. Your password stays the same.`,
  html: page(
    `<p>Hi ${escape(name)},</p><p>Use this button to set a new password. It works once, for ${minutes} minutes.</p>${button(link, 'Set a new password')}<p>If you did not ask for this, ignore this email. Your password stays the same.</p>`,
  ),
});
