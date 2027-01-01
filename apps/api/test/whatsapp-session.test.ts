import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthStore } from '../src/integrations/whatsapp/qr/auth-store';
import { WhatsAppSession } from '../src/integrations/whatsapp/qr/session';
import type { SessionOptions } from '../src/integrations/whatsapp/qr/session';
import {
  WhatsAppRecipientError,
  WhatsAppUnavailableError,
} from '../src/integrations/whatsapp/provider';
import { createLogger } from '../src/shared/logger';
import { FakeSocket, fakeSocketFactory } from './fake-whatsapp';

const log = createLogger('silent');

/** In-memory stand-in for the Postgres store, including the lease (shared between "servers"). */
function memoryStore(registered: boolean, lease: { holder: string | null; until: number }) {
  const calls = { clear: 0, releases: 0, failLease: false, restricted: 0 };
  const sent = new Map<string, number>();
  const store = {
    load: async () => ({
      state: { creds: { registered }, keys: {} },
      saveCreds: async () => undefined,
    }),
    markRegistered: async () => undefined,
    markRestricted: async () => {
      calls.restricted += 1;
    },
    takeSendSlot: async (phone: string, now: Date, limit: number) => {
      const key = `${phone} ${now.toISOString().slice(0, 10)}`;
      const count = (sent.get(key) ?? 0) + 1;
      if (count <= limit) sent.set(key, count);
      return { ok: count <= limit, limit };
    },
    clear: async () => {
      calls.clear += 1;
      lease.holder = null;
    },
    listRegistered: async () => [],
    acquireLease: async (_key: string, holder: string, ttlMs: number) => {
      if (calls.failLease) throw new Error('database unreachable');
      if (lease.holder === null || lease.holder === holder || lease.until < Date.now()) {
        lease.holder = holder;
        lease.until = Date.now() + ttlMs;
        return null;
      }
      return lease.holder;
    },
    releaseLease: async (_key: string, holder: string) => {
      calls.releases += 1;
      if (lease.holder === holder) lease.holder = null;
    },
  } as unknown as AuthStore;
  return { store, calls };
}

function make(
  over: Partial<SessionOptions> = {},
  registered = true,
  lease = { holder: null as string | null, until: 0 },
) {
  const { factory, sockets } = fakeSocketFactory();
  const sleeps: number[] = [];
  let nowMs = Date.parse('2026-11-22T10:00:00Z');
  const { store, calls } = memoryStore(registered, lease);
  const session = new WhatsAppSession(
    'k',
    store,
    factory,
    {
      minGapMs: 5000,
      jitterMs: 4000,
      dailyLimit: 3,
      holder: 'host-a:1:aaaa',
      leaseTtlMs: 60_000,
      leaseRenewMs: 20_000,
      leaseRetryMs: 15_000,
      watchdogMs: 30_000,
      stuckConnectingMs: 90_000,
      sendTimeoutMs: 30_000,
      sleep: async (ms) => {
        sleeps.push(ms);
        nowMs += ms;
      },
      now: () => new Date(nowMs),
      random: () => 0.5,
      ...over,
    },
    log,
  );
  return {
    session,
    sockets,
    sleeps,
    calls,
    lease,
    setNow: (iso: string) => (nowMs = Date.parse(iso)),
  };
}

afterEach(() => vi.useRealTimers());

describe('sending safety', () => {
  it('spaces messages out by the minimum gap plus jitter', async () => {
    const { session, sockets, sleeps } = make();
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    await session.send('9822222222', 'one');
    await session.send('9822222222', 'two');
    expect(sockets[0]!.sent.map((m) => m.text)).toEqual(['one', 'two']);
    expect(sleeps).toEqual([7000]); // 5000 + 0.5 * 4000; the first message needs no wait
  });

  it('stops at the daily limit with a retryable error, and resets the next day', async () => {
    const { session, sockets, setNow } = make({ minGapMs: 0, jitterMs: 0 });
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    for (const n of [1, 2, 3]) await session.send('9822222222', `m${n}`);
    await expect(session.send('9822222222', 'm4')).rejects.toBeInstanceOf(WhatsAppUnavailableError);
    setNow('2026-11-23T10:00:00Z');
    await session.send('9822222222', 'm4');
    expect(sockets[0]!.sent).toHaveLength(4);
  });

  it('refuses to send while not connected', async () => {
    const { session } = make();
    await expect(session.send('9822222222', 'x')).rejects.toBeInstanceOf(WhatsAppUnavailableError);
  });

  it('fails a number that is not on WhatsApp as permanent (no retries)', async () => {
    const { session, sockets } = make({ minGapMs: 0, jitterMs: 0 });
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    sockets[0]!.onWhatsApp = false;
    await expect(session.send('9822222222', 'x')).rejects.toBeInstanceOf(WhatsAppRecipientError);
  });

  it('gives up on a send WhatsApp never confirms, and the next send still works', async () => {
    vi.useFakeTimers();
    const { session, sockets } = make({ minGapMs: 0, jitterMs: 0, sendTimeoutMs: 1000 });
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    const hang = vi.spyOn(sockets[0]!, 'sendText').mockReturnValueOnce(new Promise(() => {}));
    const first = session.send('9822222222', 'stuck');
    const assertion = expect(first).rejects.toThrow(/did not confirm/);
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    hang.mockRestore();
    await session.send('9822222222', 'next');
    expect(sockets[0]!.sent.map((m) => m.text)).toEqual(['next']);
  });
});

describe('reconnecting', () => {
  it('reconnects a linked number with growing backoff, and resets after success', async () => {
    vi.useFakeTimers();
    const { session, sockets } = make();
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });

    sockets[0]!.emit({ connection: 'close', closeCode: 428 });
    await vi.advanceTimersByTimeAsync(0);
    expect(session.snapshot().state).toBe('CONNECTING');
    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(2);

    sockets[1]!.emit({ connection: 'close', closeCode: 408 }); // second failure -> 2s
    await vi.advanceTimersByTimeAsync(1999);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(3);

    sockets[2]!.emit({ connection: 'open', userPhone: '911' });
    expect(session.snapshot().state).toBe('CONNECTED');
    sockets[2]!.emit({ connection: 'close', closeCode: 428 }); // backoff restarted at 1s
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(4);
  });

  it('keeps retrying (capped at a minute) through a long outage, then recovers', async () => {
    vi.useFakeTimers();
    const { session, sockets } = make();
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    for (let i = 0; i < 12; i += 1) {
      sockets.at(-1)!.emit({ connection: 'close', closeCode: 503 });
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(sockets.length).toBe(13);
    sockets.at(-1)!.emit({ connection: 'open', userPhone: '911' });
    expect(session.isConnected()).toBe(true);
  });

  it('survives the socket factory throwing (no crash, retries)', async () => {
    vi.useFakeTimers();
    const { session, sockets } = make();
    const original = (session as unknown as { createSocket: unknown }).createSocket;
    let fail = true;
    (session as unknown as { createSocket: () => Promise<FakeSocket> }).createSocket = async () => {
      if (fail) throw new Error('boom');
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    };
    await session.start();
    expect(session.snapshot().error).toMatch(/Retrying/);
    fail = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(1);
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    expect(session.isConnected()).toBe(true);
    expect(original).toBeTypeOf('function');
  });

  it('does not fight another copy that took over the session (code 440)', async () => {
    vi.useFakeTimers();
    const { session, sockets, calls } = make();
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    sockets[0]!.emit({ connection: 'close', closeCode: 440 });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sockets).toHaveLength(1); // no reconnect attempts
    expect(session.snapshot().state).toBe('DISCONNECTED');
    expect(session.snapshot().error).toMatch(/another copy/);
    expect(calls.releases).toBe(1);
  });

  it('a session damaged three times in a row is reset for a fresh QR', async () => {
    vi.useFakeTimers();
    const { session, sockets, calls } = make();
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    for (let i = 0; i < 3; i += 1) {
      sockets.at(-1)!.emit({ connection: 'close', closeCode: 500 });
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(calls.clear).toBe(1);
    expect(session.snapshot()).toMatchObject({ state: 'DISCONNECTED', error: /damaged/ });
  });

  it('the watchdog replaces a connection stuck in "connecting"', async () => {
    vi.useFakeTimers();
    const { session, sockets } = make();
    await session.start();
    expect(session.snapshot().state).toBe('CONNECTING');
    await vi.advanceTimersByTimeAsync(125_000); // no update from WhatsApp at all
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets.length).toBeGreaterThanOrEqual(2);
  });

  it('a throwing update handler cannot escape into the process', async () => {
    const { session, sockets } = make();
    await session.start();
    (session as unknown as { onUpdate: () => void }).onUpdate = () => {
      throw new Error('bug');
    };
    expect(() => sockets[0]!.emit({ connection: 'open', userPhone: '911' })).not.toThrow();
  });

  it('stop() closes without logging out and frees the lease, so the next boot resumes', async () => {
    const { session, sockets, lease } = make();
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    await session.stop();
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets[0]!.loggedOut).toBe(false);
    expect(session.snapshot().state).toBe('DISCONNECTED');
    expect(lease.holder).toBeNull();
  });
});

describe('one server per number (lease)', () => {
  it('waits while another server holds the number, then takes over when it stops', async () => {
    vi.useFakeTimers();
    const lease = { holder: 'render-1:7:bbbb' as string | null, until: Date.now() + 60_000 };
    const { session, sockets } = make({}, true, lease);
    await session.start();
    expect(sockets).toHaveLength(0);
    expect(session.snapshot()).toMatchObject({ state: 'DISCONNECTED', error: /render-1/ });

    lease.holder = null; // the other server shut down cleanly
    await vi.advanceTimersByTimeAsync(15_000);
    expect(sockets).toHaveLength(1);
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    expect(session.isConnected()).toBe(true);
  });

  it('takes over a lease left behind by a crashed server once it expires', async () => {
    vi.useFakeTimers();
    const lease = { holder: 'crashed:9:cccc' as string | null, until: Date.now() + 20_000 };
    const { session, sockets } = make({}, true, lease);
    await session.start();
    expect(sockets).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sockets).toHaveLength(1);
  });

  it('a database blip during renewal keeps the working connection', async () => {
    vi.useFakeTimers();
    const { session, sockets, calls } = make();
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    calls.failLease = true;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(session.isConnected()).toBe(true);
    expect(sockets[0]!.closed).toBe(false);
  });

  it('closes its socket if another server legitimately took the number over', async () => {
    vi.useFakeTimers();
    const { session, sockets, lease } = make();
    await session.start();
    sockets[0]!.emit({ connection: 'open', userPhone: '911' });
    lease.holder = 'other:2:dddd';
    lease.until = Date.now() + 600_000;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sockets[0]!.closed).toBe(true);
    expect(session.snapshot()).toMatchObject({ state: 'DISCONNECTED', error: /other/ });
  });
});
