import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { Logger } from '../../../shared/logger';
import { WhatsAppUnavailableError } from '../provider';
import type { WhatsAppProvider } from '../provider';
import type { AuthStore, Restriction } from './auth-store';
import { WhatsAppSession } from './session';
import type { SessionOptions } from './session';
import type { SessionSnapshot, SocketFactory, TicketRequest } from './types';

/** Owner key of the platform's own number, used when an organiser has not linked theirs. */
export const PLATFORM_KEY = 'platform';

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface QrWhatsAppDeps {
  store: AuthStore;
  createSocket: SocketFactory;
  log: Logger;
  minGapMs: number;
  dailyLimit: number;
  /** Test seams (timings, clock, identity of this process). */
  overrides?: Partial<SessionOptions>;
}

/** All linked numbers (platform + one per organiser) and the provider that routes messages to them. */
export function createQrWhatsApp(deps: QrWhatsAppDeps) {
  const sessions = new Map<string, WhatsAppSession>();
  let requestHandler: ((ownerKey: string, request: TicketRequest) => void) | null = null;
  const options: SessionOptions = {
    minGapMs: deps.minGapMs,
    jitterMs: Math.round(deps.minGapMs * 0.8),
    dailyLimit: deps.dailyLimit,
    holder: `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`,
    leaseTtlMs: 60_000,
    leaseRenewMs: 20_000,
    leaseRetryMs: 15_000,
    watchdogMs: 30_000,
    stuckConnectingMs: 90_000,
    sendTimeoutMs: 30_000,
    sleep: realSleep,
    now: () => new Date(),
    random: Math.random,
    onTicketRequest: (ownerKey, request) => requestHandler?.(ownerKey, request),
    ...deps.overrides,
  };

  const session = (key: string): WhatsAppSession => {
    let found = sessions.get(key);
    if (!found) {
      found = new WhatsAppSession(key, deps.store, deps.createSocket, options, deps.log);
      sessions.set(key, found);
    }
    return found;
  };

  const provider: WhatsAppProvider = {
    name: 'qr',
    async send({ toPhone, body, senderKey, image, replyJid }) {
      // An answer must come from the number the buyer wrote to.
      const sender = replyJid
        ? session(senderKey ?? PLATFORM_KEY)
        : await senderFor(senderKey ?? PLATFORM_KEY);
      if (!sender?.isConnected()) {
        throw new WhatsAppUnavailableError('WhatsApp number is not connected');
      }
      const png = image ? await image.png() : undefined;
      await sender.send(replyJid ? { jid: replyJid } : toPhone, body, png);
    },
  };

  /**
   * The organiser's own number, else the platform's. If WhatsApp restricted the organiser's number,
   * its messages wait: moving them to the platform number would put every other organiser at risk.
   */
  async function senderFor(key: string): Promise<WhatsAppSession | null> {
    const own = session(key);
    if (own.isConnected()) return own;
    if (key === PLATFORM_KEY) return null;
    if ((await deps.store.restrictions()).some((r) => r.ownerKey === key)) {
      throw new WhatsAppUnavailableError(
        'On hold: WhatsApp restricted this organiser’s number. Link another number to continue',
      );
    }
    const platform = session(PLATFORM_KEY);
    return platform.isConnected() ? platform : null;
  }

  return {
    provider,

    /** Reconnects every number that was linked before the restart. */
    async startSaved(): Promise<void> {
      await deps.store.encryptStored();
      for (const key of await deps.store.listRegistered()) {
        await session(key)
          .start()
          .catch((err) => deps.log.error({ err, key }, 'whatsapp resume failed'));
      }
    },

    /** Called with every ticket request a buyer sends to one of the linked numbers. */
    onTicketRequest(handler: (ownerKey: string, request: TicketRequest) => void): void {
      requestHandler = handler;
    },

    /** The number a buyer should write to for this organiser's tickets, if one can answer now. */
    async numberFor(key: string): Promise<string | null> {
      const sender = await senderFor(key).catch(() => null);
      return sender?.snapshot().phone ?? null;
    },

    restrictions: (): Promise<Restriction[]> => deps.store.restrictions(),

    /** Lets an organiser's held messages go out from the platform number after all. */
    releaseHold: (key: string): Promise<void> => deps.store.clearRestriction(key),

    snapshot(key: string): SessionSnapshot {
      return session(key).snapshot();
    },

    /** True when messages for this key would be sent by the platform number instead. */
    platformConnected(): boolean {
      return session(PLATFORM_KEY).isConnected();
    },

    async connect(key: string): Promise<SessionSnapshot> {
      await session(key).start();
      return session(key).snapshot();
    },

    async disconnect(key: string): Promise<void> {
      await session(key).disconnect();
    },

    /** Sends through exactly this number (no fallback), for the "Send test" button. */
    async sendVia(key: string, toPhone: string, body: string): Promise<void> {
      await session(key).send(toPhone, body);
    },

    /** Shutdown: closes every socket and frees the leases so the next process takes over at once. */
    async stopAll(): Promise<void> {
      await Promise.all([...sessions.values()].map((s) => s.stop()));
    },
  };
}

export type QrWhatsApp = ReturnType<typeof createQrWhatsApp>;
