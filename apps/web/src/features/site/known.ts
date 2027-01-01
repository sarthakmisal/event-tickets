import type { PublicEventDto } from '@et/shared';

/** Shows already loaded in this visit, so their page opens at once and refreshes behind the scenes. */
const known = new Map<string, PublicEventDto>();

export function remember(events: PublicEventDto[]): PublicEventDto[] {
  for (const e of events) known.set(e.id, e);
  return events;
}
export const recall = (id: string) => known.get(id);
export const recallAll = () => (known.size > 1 ? [...known.values()] : undefined);
