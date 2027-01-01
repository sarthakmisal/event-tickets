import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys';
import type { SignalDataTypeMap } from '@whiskeysockets/baileys';
import { whatsappDailyLimit } from '@et/shared';
import { sql } from 'kysely';
import type { Db } from '../../../db/schema';
import { createSecretBox } from '../../../shared/crypto';
import type { AuthHandle } from './types';

/** Rows per INSERT; pairing writes hundreds of keys at once and the database may be far away. */
const CHUNK = 200;

const chunks = <T>(items: T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
};

/** Calendar day in India, so the daily limit resets at local midnight. */
const indianDay = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);

export interface SendSlot {
  ok: boolean;
  /** Today's limit for this number. */
  limit: number;
}

export interface Restriction {
  ownerKey: string;
  phone: string | null;
  since: Date;
}

/**
 * Baileys auth state (credentials + signal keys) persisted in Postgres, so restarts keep the link.
 * Whoever holds these keys can use the number, so they are encrypted with a key from APP_SECRET.
 */
export function createAuthStore(db: Db, secret: string) {
  const box = createSecretBox(secret, 'whatsapp-session');
  const encode = (value: unknown) => box.seal(JSON.stringify(value, BufferJSON.replacer));
  const decode = <T>(text: string): T => JSON.parse(box.open(text), BufferJSON.reviver) as T;

  // Baileys fires credential/key saves without waiting for them, and WhatsApp restarts the socket right
  // after a QR scan. Writes are queued per number, and load/clear wait for them, so the restarted socket
  // never reads stale credentials (which would show a new QR although the phone already linked).
  const pending = new Map<string, Promise<unknown>>();
  const queued = <T>(ownerKey: string, work: () => Promise<T>): Promise<T> => {
    const run = (pending.get(ownerKey) ?? Promise.resolve()).then(work);
    pending.set(
      ownerKey,
      run.catch(() => undefined),
    );
    return run;
  };
  const settled = async (ownerKey: string) => {
    await pending.get(ownerKey);
  };

  /** First time we see this number: remember when. Returns when it was first linked. */
  async function rememberNumber(phone: string): Promise<Date> {
    const row = await db
      .insertInto('whatsapp_numbers')
      .values({ phone })
      .onConflict((oc) => oc.column('phone').doUpdateSet({ phone }))
      .returning('first_linked_at')
      .executeTakeFirstOrThrow();
    return row.first_linked_at;
  }

  return {
    async load(ownerKey: string): Promise<AuthHandle> {
      await settled(ownerKey);
      const row = await db
        .selectFrom('whatsapp_sessions')
        .select('creds')
        .where('owner_key', '=', ownerKey)
        .executeTakeFirst();
      const creds = row ? decode<ReturnType<typeof initAuthCreds>>(row.creds) : initAuthCreds();
      if (!row) {
        await db
          .insertInto('whatsapp_sessions')
          .values({ owner_key: ownerKey, creds: encode(creds) })
          .onConflict((oc) => oc.column('owner_key').doNothing())
          .execute();
      }
      return {
        state: {
          creds,
          keys: {
            get: async (type, ids) => {
              const rows = ids.length
                ? await db
                    .selectFrom('whatsapp_auth_keys')
                    .select(['id', 'value'])
                    .where('owner_key', '=', ownerKey)
                    .where('type', '=', type)
                    .where('id', 'in', ids)
                    .execute()
                : [];
              const data: { [id: string]: SignalDataTypeMap[typeof type] } = {};
              for (const { id, value } of rows) {
                const parsed = decode<SignalDataTypeMap[typeof type]>(value);
                data[id] =
                  type === 'app-state-sync-key'
                    ? (proto.Message.AppStateSyncKeyData.fromObject(
                        parsed as object,
                      ) as unknown as SignalDataTypeMap[typeof type])
                    : parsed;
              }
              return data;
            },
            // One transaction, a few multi-row statements: all-or-nothing and fast even over a slow link.
            set: (data) =>
              queued(ownerKey, async () => {
                const upserts: { owner_key: string; type: string; id: string; value: string }[] =
                  [];
                const deletes: { type: string; id: string }[] = [];
                for (const [type, entries] of Object.entries(data)) {
                  for (const [id, value] of Object.entries(entries ?? {})) {
                    if (value)
                      upserts.push({ owner_key: ownerKey, type, id, value: encode(value) });
                    else deletes.push({ type, id });
                  }
                }
                if (!upserts.length && !deletes.length) return;
                await db.transaction().execute(async (trx) => {
                  for (const rows of chunks(upserts)) {
                    await trx
                      .insertInto('whatsapp_auth_keys')
                      .values(rows)
                      .onConflict((oc) =>
                        oc
                          .columns(['owner_key', 'type', 'id'])
                          .doUpdateSet({ value: (eb) => eb.ref('excluded.value') }),
                      )
                      .execute();
                  }
                  for (const rows of chunks(deletes)) {
                    await trx
                      .deleteFrom('whatsapp_auth_keys')
                      .where('owner_key', '=', ownerKey)
                      .where((eb) =>
                        eb.or(
                          rows.map((r) => eb.and([eb('type', '=', r.type), eb('id', '=', r.id)])),
                        ),
                      )
                      .execute();
                  }
                });
              }),
          },
        },
        saveCreds: () =>
          queued(ownerKey, async () => {
            await db
              .updateTable('whatsapp_sessions')
              .set({ creds: encode(creds), updated_at: new Date() })
              .where('owner_key', '=', ownerKey)
              .execute();
          }),
      };
    },

    async markRegistered(ownerKey: string, phone: string): Promise<void> {
      await db
        .updateTable('whatsapp_sessions')
        .set({ registered: true, phone })
        .where('owner_key', '=', ownerKey)
        .execute();
      if (phone) await rememberNumber(phone);
      await this.clearRestriction(ownerKey);
    },

    /**
     * Counts one message against today's limit of this number. In the database, and per number rather
     * than per link, so neither a restart nor linking again gives extra messages.
     */
    async takeSendSlot(phone: string, now: Date, fullLimit: number): Promise<SendSlot> {
      const linkedAt = await rememberNumber(phone);
      const days = Math.floor((now.getTime() - linkedAt.getTime()) / 86_400_000);
      const limit = whatsappDailyLimit(days, fullLimit);
      const row = await db
        .insertInto('whatsapp_usage')
        .values({ phone, day: indianDay(now), sent: 1 })
        .onConflict((oc) =>
          oc
            .columns(['phone', 'day'])
            .doUpdateSet({ sent: sql<number>`whatsapp_usage.sent + 1` })
            .where('whatsapp_usage.sent', '<', limit),
        )
        .returning('sent')
        .executeTakeFirst();
      return { ok: row !== undefined, limit };
    },

    /** WhatsApp restricted the number: hold its messages, and start slowly if it ever comes back. */
    async markRestricted(ownerKey: string, phone: string | null): Promise<void> {
      await db
        .insertInto('whatsapp_restrictions')
        .values({ owner_key: ownerKey, phone })
        .onConflict((oc) =>
          oc.column('owner_key').doUpdateSet({ phone, restricted_at: sql<Date>`now()` }),
        )
        .execute();
      if (phone) {
        await db
          .updateTable('whatsapp_numbers')
          .set({ first_linked_at: sql<Date>`now()` })
          .where('phone', '=', phone)
          .execute();
      }
    },

    async clearRestriction(ownerKey: string): Promise<void> {
      await db.deleteFrom('whatsapp_restrictions').where('owner_key', '=', ownerKey).execute();
    },

    async restrictions(): Promise<Restriction[]> {
      const rows = await db.selectFrom('whatsapp_restrictions').selectAll().execute();
      return rows.map((r) => ({ ownerKey: r.owner_key, phone: r.phone, since: r.restricted_at }));
    },

    /** Encrypts sessions stored before encryption was added. Safe to run on every start. */
    async encryptStored(): Promise<void> {
      const sessions = await db
        .selectFrom('whatsapp_sessions')
        .select(['owner_key', 'creds'])
        .where('creds', 'not like', 'enc1:%')
        .execute();
      for (const s of sessions) {
        await db
          .updateTable('whatsapp_sessions')
          .set({ creds: box.seal(s.creds) })
          .where('owner_key', '=', s.owner_key)
          .where('creds', '=', s.creds)
          .execute();
      }
      for (;;) {
        const keys = await db
          .selectFrom('whatsapp_auth_keys')
          .selectAll()
          .where('value', 'not like', 'enc1:%')
          .limit(CHUNK)
          .execute();
        if (!keys.length) return;
        await db
          .insertInto('whatsapp_auth_keys')
          .values(keys.map((k) => ({ ...k, value: box.seal(k.value) })))
          .onConflict((oc) =>
            oc
              .columns(['owner_key', 'type', 'id'])
              .doUpdateSet({ value: (eb) => eb.ref('excluded.value') }),
          )
          .execute();
      }
    },

    /** Forgets the link entirely (keys cascade). */
    async clear(ownerKey: string): Promise<void> {
      await settled(ownerKey);
      await db.deleteFrom('whatsapp_sessions').where('owner_key', '=', ownerKey).execute();
    },

    /** Sessions that were linked before, to reconnect on boot. */
    async listRegistered(): Promise<string[]> {
      const rows = await db
        .selectFrom('whatsapp_sessions')
        .select('owner_key')
        .where('registered', '=', true)
        .execute();
      return rows.map((r) => r.owner_key);
    },

    /**
     * Takes (or renews) the right to run this session. Uses the database clock so servers with skewed
     * clocks agree. Returns null when we hold it, otherwise who does.
     */
    async acquireLease(ownerKey: string, holder: string, ttlMs: number): Promise<string | null> {
      const until = sql<Date>`now() + ${`${Math.round(ttlMs)} milliseconds`}::interval`;
      const taken = await db
        .updateTable('whatsapp_sessions')
        .set({ lease_holder: holder, lease_until: until })
        .where('owner_key', '=', ownerKey)
        .where((eb) =>
          eb.or([
            eb('lease_holder', 'is', null),
            eb('lease_holder', '=', holder),
            eb('lease_until', '<', sql<Date>`now()`),
          ]),
        )
        .returning('owner_key')
        .executeTakeFirst();
      if (taken) return null;
      const row = await db
        .selectFrom('whatsapp_sessions')
        .select('lease_holder')
        .where('owner_key', '=', ownerKey)
        .executeTakeFirst();
      // No row at all: nothing to hold (the session was cleared), so nobody else holds it either.
      return row ? (row.lease_holder ?? 'another server') : null;
    },

    async releaseLease(ownerKey: string, holder: string): Promise<void> {
      await db
        .updateTable('whatsapp_sessions')
        .set({ lease_holder: null, lease_until: null })
        .where('owner_key', '=', ownerKey)
        .where('lease_holder', '=', holder)
        .execute();
    },
  };
}

export type AuthStore = ReturnType<typeof createAuthStore>;
