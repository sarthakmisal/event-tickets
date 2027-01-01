import type { WhatsAppHoldDto, WhatsAppStatusDto } from '@et/shared';
import type { Db } from '../../db/schema';
import type { QrWhatsApp } from '../../integrations/whatsapp/qr/manager';
import { PLATFORM_KEY } from '../../integrations/whatsapp/qr/manager';
import { WhatsAppUnavailableError } from '../../integrations/whatsapp/provider';
import { badRequest, conflict, forbidden } from '../../shared/errors';
import type { Actor } from '../auth/actor';
import { organiserScope } from '../auth/actor';
import { organisersRepository } from '../organisers/organisers.repository';

const TEST_MESSAGE = 'Test message from Event Tickets. Your WhatsApp number is connected ✅';

/**
 * Lets the owner link the platform's number and each organiser link their own by scanning a QR.
 * Only available when WHATSAPP_PROVIDER=qr; otherwise the panel hides the card.
 */
export function createWhatsAppService(qr: QrWhatsApp | null, db: Db) {
  const keyOf = (actor: Actor) => organiserScope(actor) ?? PLATFORM_KEY;

  /** Restricted numbers this actor should know about (owner: all, organiser: their own). */
  async function holds(manager: QrWhatsApp, key: string): Promise<WhatsAppHoldDto[]> {
    const mine = (await manager.restrictions()).filter(
      (r) => key === PLATFORM_KEY || r.ownerKey === key,
    );
    return Promise.all(
      mine.map(async (r) => {
        const isPlatform = r.ownerKey === PLATFORM_KEY;
        const organiser = isPlatform
          ? undefined
          : await organisersRepository(db).findById(r.ownerKey);
        return {
          organiserId: isPlatform ? null : r.ownerKey,
          name: isPlatform ? 'Platform number' : (organiser?.name ?? 'Organiser'),
          phone: r.phone,
          since: r.since.toISOString(),
        };
      }),
    );
  }

  const status = async (actor: Actor): Promise<WhatsAppStatusDto> => {
    if (!qr) {
      return {
        supported: false,
        scope: 'PLATFORM',
        state: 'DISCONNECTED',
        qr: null,
        phone: null,
        error: null,
        fallbackConnected: false,
        onHold: [],
      };
    }
    const key = keyOf(actor);
    const snap = qr.snapshot(key);
    const onHold = await holds(qr, key);
    const restricted = onHold.some((h) => (h.organiserId ?? PLATFORM_KEY) === key);
    return {
      supported: true,
      scope: key === PLATFORM_KEY ? 'PLATFORM' : 'ORGANISER',
      state: snap.state,
      qr: snap.qr,
      phone: snap.phone,
      error: snap.error,
      fallbackConnected: key !== PLATFORM_KEY && !restricted && qr.platformConnected(),
      onHold,
    };
  };

  const enabled = () => {
    if (!qr) throw conflict('QR WhatsApp is not enabled on this server (set WHATSAPP_PROVIDER=qr)');
    return qr;
  };

  return {
    status,

    async connect(actor: Actor): Promise<WhatsAppStatusDto> {
      await enabled().connect(keyOf(actor));
      return status(actor);
    },

    async disconnect(actor: Actor): Promise<WhatsAppStatusDto> {
      await enabled().disconnect(keyOf(actor));
      return status(actor);
    },

    /** The owner takes over a restricted organiser's waiting messages with the platform number. */
    async releaseHold(actor: Actor, organiserId: string): Promise<WhatsAppStatusDto> {
      if (actor.role !== 'OWNER') throw forbidden();
      await enabled().releaseHold(organiserId);
      return status(actor);
    },

    async sendTest(actor: Actor, phone: string): Promise<void> {
      const manager = enabled();
      const key = keyOf(actor);
      if (manager.snapshot(key).state !== 'CONNECTED')
        throw conflict('Connect your WhatsApp number first');
      try {
        await manager.sendVia(key, phone, TEST_MESSAGE);
      } catch (err) {
        if (err instanceof WhatsAppUnavailableError) throw conflict(err.message);
        throw badRequest(err instanceof Error ? err.message : 'Could not send the test message');
      }
    },
  };
}

export type WhatsAppService = ReturnType<typeof createWhatsAppService>;
