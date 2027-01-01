import type {
  ConnectionUpdate,
  SocketFactory,
  TicketRequest,
  WaSocket,
} from '../src/integrations/whatsapp/qr/types';

/** A WhatsApp client that never touches the network; tests drive it by calling emit(). */
export class FakeSocket implements WaSocket {
  sent: { jid: string; text: string; image?: Buffer }[] = [];
  /** Fail sends after this many succeeded (null = never). */
  failAfter: number | null = null;
  onWhatsApp = true;
  loggedOut = false;
  closed = false;
  private listener: ((update: ConnectionUpdate) => void) | null = null;

  onUpdate(listener: (update: ConnectionUpdate) => void): void {
    this.listener = listener;
  }
  private requestListener: ((request: TicketRequest) => void) | null = null;
  onTicketRequest(listener: (request: TicketRequest) => void): void {
    this.requestListener = listener;
  }
  /** A buyer writes to this number. */
  emitRequest(request: TicketRequest): void {
    this.requestListener?.(request);
  }
  emit(update: ConnectionUpdate): void {
    this.listener?.(update);
  }
  async resolve(phoneDigits: string): Promise<string | null> {
    return this.onWhatsApp ? `${phoneDigits}@s.whatsapp.net` : null;
  }
  async sendText(jid: string, text: string): Promise<void> {
    this.check();
    this.sent.push({ jid, text });
  }
  async sendImage(jid: string, image: Buffer, caption: string): Promise<void> {
    this.check();
    this.sent.push({ jid, text: caption, image });
  }
  private check() {
    if (this.failAfter !== null && this.sent.length >= this.failAfter) {
      throw new Error('connection dropped mid-send');
    }
  }
  async logout(): Promise<void> {
    this.loggedOut = true;
  }
  close(): void {
    this.closed = true;
  }
}

/** Factory that records every socket it creates, in order. */
export function fakeSocketFactory() {
  const sockets: FakeSocket[] = [];
  const factory: SocketFactory = async () => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  };
  return { factory, sockets };
}

export const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
