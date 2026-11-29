export type MessageTemplateName = 'BOOKING_CONFIRMED';

export const MESSAGE_TEMPLATES: Record<MessageTemplateName, string> = {
  BOOKING_CONFIRMED:
    'Hi {{name}}, your booking for *{{event}}* is confirmed ✅\n\n' +
    '🗓 {{when}}\n' +
    '📍 {{venue}}\n' +
    '🎟 {{items}} · {{amount}}\n\n' +
    'Show the QR at the gate. All your tickets: {{link}}',
};

export function renderTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(vars[key] ?? ''));
}
