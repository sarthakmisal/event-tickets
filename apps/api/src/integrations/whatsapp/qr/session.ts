import type { Logger } from '../../../shared/logger';
import { WhatsAppRecipientError, WhatsAppUnavailableError } from '../provider';
import { DecryptError } from '../../../shared/crypto';
import type { AuthStore } from './auth-store';
import type {
  ConnectionUpdate,
  SessionSnapshot,
  SocketFactory,
  TicketRequest,
  WaSocket,
  WaState,
} from './types';

export interface SessionOptions {
  /** Minimum pause between two sends; a random extra up to `jitterMs` is added. */
  minGapMs: number;
  jitterMs: number;
  /** Messages per day per number once it is established; a new number starts lower. */
  dailyLimit: number;
  /** Identifies this process in the session lease (host:pid:random). */
  holder: string;
  /** Lease length and renewal period: a crashed process frees the number after `leaseTtlMs`. */
  leaseTtlMs: number;
  leaseRenewMs: number;
  /** How often to retry when another process holds the number. */
  leaseRetryMs: number;
  /** Health check period, and how long "connecting" may last before the socket is replaced. */
  watchdogMs: number;
  stuckConnectingMs: number;
  /** Longest wait for WhatsApp to answer a lookup or a send. */
  sendTimeoutMs: number;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
  random: () => number;
  /** A buyer wrote to this number asking for their tickets. */
  onTicketRequest?: (ownerKey: string, request: TicketRequest) => void;
}

// WhatsApp disconnect codes (Baileys DisconnectReason).
const LOGGED_OUT = 401;
const FORBIDDEN = 403;
const TIMED_OUT = 408;
const REPLACED = 440; // the same linked session was opened by another copy of the app
const BAD_SESSION = 500;
const RESTART_REQUIRED = 515; // WhatsApp asks for a fresh socket right after the QR is scanned
const MAX_BACKOFF_MS = 60_000;
const BAD_SESSION_LIMIT = 3;

const shortHolder = (holder: string) => holder.split(':')[0] ?? holder;

class TimeoutError extends Error {}
function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * One linked WhatsApp number: connect / QR / reconnect state machine plus a throttled sender.
 *
 * Reliability rules: only the process holding the database lease runs the socket; every failure path
 * either reconnects with backoff or stops with a reason the panel shows; a watchdog restarts anything
 * that got stuck; nothing here may throw into the event loop.
 */
export class WhatsAppSession {
  private state: WaState = 'DISCONNECTED';
  private qr: string | null = null;
  private phone: string | null = null;
  private lastError: string | null = null;
  private socket: WaSocket | null = null;
  private opening = false;
  private wanted = false;
  private registered = false;
  private holdsLease = false;
  private retries = 0;
  private failuresSinceOpen = 0;
  private lastActivityAt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private leaseTimer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private sendChain: Promise<unknown> = Promise.resolve();
  private lastSentAt = 0;
  /** The saved link cannot be read with this APP_SECRET. */
  private unreadable = false;

  constructor(
    readonly ownerKey: string,
    private readonly store: AuthStore,
    private readonly createSocket: SocketFactory,
    private readonly opts: SessionOptions,
    private readonly log: Logger,
  ) {}

  snapshot(): SessionSnapshot {
    return { state: this.state, qr: this.qr, phone: this.phone, error: this.lastError };
  }

  isConnected(): boolean {
    return this.state === 'CONNECTED' && this.socket !== null;
  }

  /** Starts (or resumes) the connection. Safe to call repeatedly. */
  async start(): Promise<void> {
    this.wanted = true;
    this.lastError = null;
    this.startWatchdog();
    if (this.socket || this.opening) return;
    this.clearReconnect();
    if (this.unreadable) {
      // Pressing Connect after that message: start over with a new QR.
      this.unreadable = false;
      await this.store.clear(this.ownerKey);
    }
    this.state = 'CONNECTING';
    await this.open();
  }

  /** Unlinks the number from this app (also removes the device on the phone) and forgets the session. */
  async disconnect(): Promise<void> {
    this.wanted = false;
    this.stopTimers();
    const socket = this.socket;
    this.socket = null;
    try {
      if (socket) await withTimeout(socket.logout(), 10_000, 'logout timed out');
    } catch (err) {
      this.log.warn({ err, ownerKey: this.ownerKey }, 'whatsapp logout failed');
    }
    socket?.close();
    await this.store.clear(this.ownerKey);
    this.holdsLease = false;
    this.reset();
  }

  /** Process shutdown: close the socket but keep the link so the next boot reconnects. */
  async stop(): Promise<void> {
    this.wanted = false;
    this.stopTimers();
    this.socket?.close();
    this.socket = null;
    this.state = 'DISCONNECTED';
    this.qr = null;
    await this.releaseLease();
  }

  /** Sends one text or image, one at a time, with a pause between messages and a daily limit. */
  send(to: string | { jid: string }, body: string, png?: Buffer): Promise<void> {
    const run = this.sendChain.then(() => this.sendNow(to, body, png));
    this.sendChain = run.catch(() => undefined);
    return run;
  }

  private async sendNow(to: string | { jid: string }, body: string, png?: Buffer): Promise<void> {
    this.assertConnected();
    const slot = await this.store.takeSendSlot(
      this.phone ?? this.ownerKey,
      this.opts.now(),
      this.opts.dailyLimit,
    );
    if (!slot.ok) {
      throw new WhatsAppUnavailableError(
        `Daily WhatsApp limit reached (${slot.limit} today; a new number starts low). Continues tomorrow`,
      );
    }
    const gap = this.opts.minGapMs + this.opts.random() * this.opts.jitterMs;
    const wait = this.lastSentAt + gap - this.opts.now().getTime();
    if (wait > 0) await this.opts.sleep(wait);
    const socket = this.assertConnected();

    const limit = this.opts.sendTimeoutMs;
    const jid =
      typeof to === 'string'
        ? await withTimeout(
            socket.resolve(to.replace(/\D/g, '')),
            limit,
            'WhatsApp did not answer the number lookup in time',
          )
        : to.jid;
    if (!jid) throw new WhatsAppRecipientError('This number is not on WhatsApp');
    await withTimeout(
      png ? socket.sendImage(jid, png, body) : socket.sendText(jid, body),
      limit,
      'WhatsApp did not confirm the send in time',
    );
    this.lastSentAt = this.opts.now().getTime();
  }

  private assertConnected(): WaSocket {
    if (this.state !== 'CONNECTED' || !this.socket) {
      throw new WhatsAppUnavailableError('WhatsApp number is not connected');
    }
    return this.socket;
  }

  private async open(): Promise<void> {
    if (!this.wanted || this.opening || this.socket) return;
    this.opening = true;
    try {
      const auth = await this.store.load(this.ownerKey);
      this.registered = auth.state.creds.registered === true;

      const holder = await this.store.acquireLease(
        this.ownerKey,
        this.opts.holder,
        this.opts.leaseTtlMs,
      );
      if (holder) {
        // Another copy of the app runs this number. Wait for it to stop instead of fighting it.
        this.holdsLease = false;
        this.state = 'DISCONNECTED';
        this.qr = null;
        this.lastError = `This number is running on another server (${shortHolder(holder)}). Stop it there, or wait: it moves here automatically once that one stops.`;
        this.log.warn({ ownerKey: this.ownerKey, holder }, 'whatsapp session held elsewhere');
        this.schedule(this.opts.leaseRetryMs);
        return;
      }
      this.holdsLease = true;
      this.startLeaseRenewal();
      if (!this.wanted) return;

      const socket = await this.createSocket(auth, this.log);
      if (!this.wanted) {
        socket.close();
        return;
      }
      this.socket = socket;
      this.lastActivityAt = Date.now();
      if (this.state === 'DISCONNECTED') this.state = 'CONNECTING';
      socket.onUpdate((update) => {
        try {
          this.onUpdate(socket, update);
        } catch (err) {
          this.log.error({ err, ownerKey: this.ownerKey }, 'whatsapp update handling failed');
        }
      });
      socket.onTicketRequest((request) => {
        if (socket === this.socket) this.opts.onTicketRequest?.(this.ownerKey, request);
      });
    } catch (err) {
      if (err instanceof DecryptError) {
        // Do not touch the saved link: this may be a laptop pointed at the live database.
        this.log.error({ ownerKey: this.ownerKey }, 'whatsapp session uses another APP_SECRET');
        this.unreadable = true;
        this.wanted = false;
        this.stopTimers();
        this.state = 'DISCONNECTED';
        this.lastError =
          'The saved link was made with a different APP_SECRET. Restore that secret, or press Connect to link again';
        return;
      }
      this.log.error({ err, ownerKey: this.ownerKey }, 'whatsapp connect failed');
      this.socket = null;
      this.lastError = 'Could not start WhatsApp. Retrying automatically';
      this.scheduleReconnect();
    } finally {
      this.opening = false;
    }
  }

  private onUpdate(socket: WaSocket, update: ConnectionUpdate): void {
    if (socket !== this.socket) return; // an old socket still talking
    this.lastActivityAt = Date.now();
    if (update.qr) {
      this.state = 'QR';
      this.qr = update.qr;
    }
    if (update.connection === 'open') {
      this.state = 'CONNECTED';
      this.qr = null;
      this.lastError = null;
      this.registered = true;
      this.retries = 0;
      this.failuresSinceOpen = 0;
      this.phone = update.userPhone ?? this.phone;
      this.log.info({ ownerKey: this.ownerKey, phone: this.phone }, 'whatsapp connected');
      void this.store
        .markRegistered(this.ownerKey, this.phone ?? '')
        .catch((err: unknown) => this.log.error({ err }, 'whatsapp markRegistered failed'));
    }
    if (update.connection === 'close') void this.onClose(update.closeCode);
  }

  private async onClose(code: number | undefined): Promise<void> {
    this.log.info({ ownerKey: this.ownerKey, code }, 'whatsapp connection closed');
    this.socket?.close();
    this.socket = null;
    this.qr = null;
    if (!this.wanted) {
      this.state = 'DISCONNECTED';
      return;
    }
    this.failuresSinceOpen += 1;

    if (code === LOGGED_OUT || code === FORBIDDEN) {
      // Unlinked from the phone (or the number was restricted): the saved session is useless.
      this.log.warn({ ownerKey: this.ownerKey, code }, 'whatsapp session ended');
      if (code === FORBIDDEN) {
        await this.store
          .markRestricted(this.ownerKey, this.phone)
          .catch((err: unknown) => this.log.error({ err }, 'could not record the restriction'));
      }
      await this.forget(
        code === FORBIDDEN
          ? 'WhatsApp restricted this number. Its messages are on hold'
          : 'Logged out from the phone. Scan the QR again to reconnect',
      );
      return;
    }
    if (code === REPLACED) {
      // Another copy of the app opened this same session (usually an old version, or a second server on
      // the same database). Reconnecting would kick it out and get kicked back, forever. Stay down.
      this.log.warn({ ownerKey: this.ownerKey }, 'whatsapp session taken over by another instance');
      this.lastError =
        'This number was opened by another copy of the app. Run the app in only one place per database, then press Connect';
      this.wanted = false;
      this.stopTimers();
      this.state = 'DISCONNECTED';
      await this.releaseLease();
      return;
    }
    if (code === TIMED_OUT && !this.registered) {
      // QR was never scanned: stop instead of generating QR codes forever.
      await this.forget('QR was not scanned in time, or WhatsApp could not be reached. Try again');
      return;
    }
    if (code === BAD_SESSION && this.failuresSinceOpen >= BAD_SESSION_LIMIT) {
      await this.forget('The saved WhatsApp session is damaged. Scan the QR again');
      return;
    }
    this.state = 'CONNECTING';
    if (code === RESTART_REQUIRED) {
      await this.open();
      return;
    }
    this.scheduleReconnect();
  }

  /** Stops for good and deletes the saved link, with a reason for the panel. */
  private async forget(reason: string): Promise<void> {
    this.lastError = reason;
    this.wanted = false;
    this.stopTimers();
    this.holdsLease = false;
    await this.store.clear(this.ownerKey).catch(() => undefined);
    this.reset();
  }

  private scheduleReconnect(): void {
    const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.retries);
    this.retries += 1;
    this.schedule(delay);
  }

  private schedule(delay: number): void {
    if (!this.wanted) {
      this.state = 'DISCONNECTED';
      return;
    }
    if (this.state !== 'DISCONNECTED') this.state = 'CONNECTING';
    this.clearReconnect();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.open();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private startLeaseRenewal(): void {
    if (this.leaseTimer) return;
    this.leaseTimer = setInterval(() => void this.renewLease(), this.opts.leaseRenewMs);
    this.leaseTimer.unref?.();
  }

  private async renewLease(): Promise<void> {
    if (!this.wanted || !this.holdsLease) return;
    try {
      const holder = await this.store.acquireLease(
        this.ownerKey,
        this.opts.holder,
        this.opts.leaseTtlMs,
      );
      if (!holder) return;
      // We were away too long (database unreachable) and another process took the number over.
      this.log.warn({ ownerKey: this.ownerKey, holder }, 'whatsapp lease lost');
      this.holdsLease = false;
      if (this.leaseTimer) clearInterval(this.leaseTimer);
      this.leaseTimer = null;
      const socket = this.socket;
      this.socket = null;
      socket?.close();
      this.state = 'DISCONNECTED';
      this.lastError = `Another server (${shortHolder(holder)}) took over this number`;
      this.schedule(this.opts.leaseRetryMs);
    } catch (err) {
      // A database blip must not drop a working connection; the next renewal tries again.
      this.log.warn({ err, ownerKey: this.ownerKey }, 'whatsapp lease renewal failed');
    }
  }

  private async releaseLease(): Promise<void> {
    if (!this.holdsLease) return;
    this.holdsLease = false;
    await this.store
      .releaseLease(this.ownerKey, this.opts.holder)
      .catch((err: unknown) => this.log.warn({ err }, 'whatsapp lease release failed'));
  }

  private startWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => this.watchdog(), this.opts.watchdogMs);
    this.watchdogTimer.unref?.();
  }

  /** Recovers from anything that slipped through: a lost timer, or a socket that never finished. */
  private watchdog(): void {
    if (!this.wanted) return;
    if (!this.socket && !this.opening && !this.reconnectTimer) {
      this.log.warn({ ownerKey: this.ownerKey }, 'whatsapp watchdog: restarting idle session');
      void this.open();
      return;
    }
    if (
      this.socket &&
      this.state === 'CONNECTING' &&
      Date.now() - this.lastActivityAt > this.opts.stuckConnectingMs
    ) {
      this.log.warn({ ownerKey: this.ownerKey }, 'whatsapp watchdog: connection stuck, replacing');
      const socket = this.socket;
      this.socket = null;
      socket.close();
      this.scheduleReconnect();
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private stopTimers(): void {
    this.clearReconnect();
    if (this.leaseTimer) clearInterval(this.leaseTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.leaseTimer = null;
    this.watchdogTimer = null;
  }

  private reset(): void {
    this.state = 'DISCONNECTED';
    this.qr = null;
    this.phone = null;
    this.registered = false;
    this.retries = 0;
    this.failuresSinceOpen = 0;
  }
}
