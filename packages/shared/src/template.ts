export type MessageTemplateName = 'BOOKING_CONFIRMED';

/** No date or venue in the text: it cannot be updated once sent. The link always shows the latest. */
export const MESSAGE_TEMPLATES: Record<MessageTemplateName, string> = {
  BOOKING_CONFIRMED:
    'Hi {{name}}, your booking for *{{event}}* is confirmed ✅\n\n' +
    '🎟 {{items}} · {{amount}}\n\n' +
    'Show the QR at the gate. Your tickets with the latest date and venue: {{link}}',
};

export function renderTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(vars[key] ?? ''));
}

/** What an organiser sends by hand (wa.me) to a buyer who lost their tickets. */
export const ticketShareText = (name: string, event: string, link: string): string =>
  `Hi ${name}, here are your tickets for *${event}*: ${link}\n\nShow the QR at the gate.`;
