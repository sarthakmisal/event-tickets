import { pathToFileURL } from 'node:url';
import { Migrator } from 'kysely/migration';
import type { Db } from './schema';
import * as init from './migrations/001_init';
import * as whatsappSessions from './migrations/002_whatsapp_sessions';
import * as whatsappLease from './migrations/003_whatsapp_lease';
import * as paymentLifecycle from './migrations/004_payment_lifecycle';
import * as catalogueSeating from './migrations/005_catalogue_seating';
import * as accessSafety from './migrations/006_access_and_whatsapp_safety';
import * as cashPayouts from './migrations/007_cash_payouts_history';
import * as chargesRequests from './migrations/008_charges_payout_requests';

export function createMigrator(db: Db): Migrator {
  return new Migrator({
    db,
    provider: {
      getMigrations: async () => ({
        '001_init': init,
        '002_whatsapp_sessions': whatsappSessions,
        '003_whatsapp_lease': whatsappLease,
        '004_payment_lifecycle': paymentLifecycle,
        '005_catalogue_seating': catalogueSeating,
        '006_access_and_whatsapp_safety': accessSafety,
        '007_cash_payouts_history': cashPayouts,
        '008_charges_payout_requests': chargesRequests,
      }),
    },
  });
}

export async function migrateToLatest(db: Db): Promise<string[]> {
  const { error, results } = await createMigrator(db).migrateToLatest();
  if (error) throw error;
  return (results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName);
}

// CLI: `npm run db:migrate`
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { loadEnv } = await import('../config/env');
  const { createDb } = await import('./client');
  const db = createDb(loadEnv().DATABASE_URL);
  try {
    const applied = await migrateToLatest(db);
    console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
  } finally {
    await db.destroy();
  }
}
