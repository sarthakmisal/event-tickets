/**
 * Anything that can deliver a WhatsApp text. Implementations: console (dev), the linked-device
 * QR sender and the official Cloud API sender. `send` must throw on failure so the outbox retries.
 */
/** A picture with a caption (`body`). `png` for senders that upload, `url` for those that fetch it. */
export interface WhatsAppImage {
  png: () => Promise<Buffer>;
  url: string;
}

export interface WhatsAppMessage {
  toPhone: string;
  /** The text, or the caption when `image` is set. */
  body: string;
  /** The organiser the message belongs to; providers with per-organiser numbers use it. */
  senderKey?: string;
  /** Answer in this chat, from exactly the number in `senderKey` (the buyer wrote to it). */
  replyJid?: string;
  image?: WhatsAppImage;
}

export interface WhatsAppProvider {
  readonly name: string;
  send(message: WhatsAppMessage): Promise<void>;
}

/**
 * The provider cannot send right now for a reason that is not the message's fault
 * (number not linked, daily limit reached). The outbox keeps the message queued and does not
 * count the attempt, so nothing is lost while the number is disconnected.
 */
export class WhatsAppUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhatsAppUnavailableError';
  }
}

/** Retrying cannot help (the number is not on WhatsApp): the outbox fails the message at once. */
export class WhatsAppRecipientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhatsAppRecipientError';
  }
}
