import makeWASocket, {
  Browsers,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';
import type { WAVersion } from '@whiskeysockets/baileys';
import { extractTicketRequest } from '@et/shared';
import type { ConnectionUpdate, SocketFactory } from './types';

let cachedVersion: { version: WAVersion; at: number } | null = null;

/** Current WhatsApp Web version (cached 6h, 5s lookup budget); the library default when offline. */
async function webVersion(): Promise<WAVersion | undefined> {
  if (cachedVersion && Date.now() - cachedVersion.at < 6 * 3_600_000) return cachedVersion.version;
  const lookup = fetchLatestBaileysVersion().then((v) => v.version);
  const timeout = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 5_000));
  const version = await Promise.race([lookup, timeout]).catch(() => undefined);
  if (version) cachedVersion = { version, at: Date.now() };
  return version;
}

/**
 * Adapter from Baileys (unofficial WhatsApp Web client) to our small WaSocket interface.
 * This is the only file that touches the library, so a library change stays contained here.
 */
export const createBaileysSocket: SocketFactory = async (auth, log) => {
  const logger = log.child({ module: 'baileys' }, { level: 'warn' });
  const version = await webVersion();

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: {
      creds: auth.state.creds,
      keys: makeCacheableSignalKeyStore(auth.state.keys, logger),
    },
    logger,
    browser: Browsers.ubuntu('Event Tickets'),
    markOnlineOnConnect: false, // do not steal "online" from the phone
    // We only send; skipping chat history keeps pairing fast and the database small.
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    generateHighQualityLinkPreview: false,
    connectTimeoutMs: 30_000,
    defaultQueryTimeoutMs: 30_000,
    keepAliveIntervalMs: 25_000,
    // Asked when a recipient's phone requests a resend; we keep no message store.
    getMessage: async () => undefined,
  });

  sock.ev.on('creds.update', () => {
    auth.saveCreds().catch((err: unknown) => log.error({ err }, 'whatsapp creds save failed'));
  });

  return {
    onUpdate(listener) {
      sock.ev.on('connection.update', (u) => {
        const update: ConnectionUpdate = {};
        if (u.qr) update.qr = u.qr;
        if (u.connection === 'open') {
          update.connection = 'open';
          const id = sock.user?.id ?? '';
          update.userPhone = id.split('@')[0]?.split(':')[0] ?? '';
        }
        if (u.connection === 'close') {
          update.connection = 'close';
          const error = u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined;
          const code = error?.output?.statusCode;
          if (code !== undefined) update.closeCode = code;
        }
        if (update.qr || update.connection) listener(update);
      });
    },
    onTicketRequest(listener) {
      // This is a real person's WhatsApp: everything except a ticket request is dropped right here,
      // never logged or stored. 'append' covers requests that arrived while we were restarting.
      sock.ev.on('messages.upsert', ({ messages }) => {
        for (const m of messages) {
          const jid = m.key.remoteJid;
          if (!jid || m.key.fromMe || !/@(s\.whatsapp\.net|lid)$/.test(jid)) continue;
          const text = m.message?.conversation ?? m.message?.extendedTextMessage?.text ?? '';
          const code = extractTicketRequest(text);
          if (code) listener({ jid, code });
        }
      });
    },
    async resolve(phoneDigits) {
      const results = await sock.onWhatsApp(phoneDigits);
      const result = results?.[0];
      return result?.exists ? result.jid : null;
    },
    async sendText(jid, text) {
      await sock.sendMessage(jid, { text });
    },
    async sendImage(jid, png, caption) {
      await sock.sendMessage(jid, { image: png, mimetype: 'image/png', caption });
    },
    async logout() {
      await sock.logout();
    },
    close() {
      try {
        sock.end(undefined);
      } catch {
        // already closed
      }
    },
  };
};
