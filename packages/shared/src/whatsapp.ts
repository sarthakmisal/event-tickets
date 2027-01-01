/**
 * How tickets go out on WhatsApp without surprising anyone: a buyer either ticks the consent box on a
 * paid booking, or asks for the tickets by sending us a short code from their own WhatsApp.
 */
const REQUEST_PATTERN = /\bTKT-([0-9A-HJKMNP-TV-Z]{10})\b/i;

export const ticketRequestText = (code: string): string => `Please send my tickets (TKT-${code})`;

/** The request code in an incoming message, or null (every other message is ignored). */
export function extractTicketRequest(text: string): string | null {
  return REQUEST_PATTERN.exec(text)?.[1]?.toUpperCase() ?? null;
}

/** wa.me link that opens a chat with our number and the request already typed. */
export const ticketRequestLink = (senderPhone: string, code: string): string =>
  `https://wa.me/${senderPhone.replace(/\D/g, '')}?text=${encodeURIComponent(ticketRequestText(code))}`;

/** Messages a newly linked number may send on its 1st, 2nd, ... day before the full limit applies. */
const NEW_NUMBER_LIMITS = [20, 40, 80, 120];

export function whatsappDailyLimit(daysSinceLinked: number, fullLimit: number): number {
  return Math.min(fullLimit, NEW_NUMBER_LIMITS[Math.max(0, daysSinceLinked)] ?? fullLimit);
}

/** A message can be sent again by hand this many times, this far apart. */
export const MAX_RESENDS = 3;
export const RESEND_GAP_MINUTES = 5;
