import type { Logger } from '../../shared/logger';
import type { WhatsAppProvider } from './provider';

export function createConsoleProvider(log: Logger): WhatsAppProvider {
  return {
    name: 'console',
    async send({ toPhone, body, image }) {
      log.info(
        { toPhone, body, image: image?.url },
        'whatsapp (console provider) — not actually sent',
      );
    },
  };
}
