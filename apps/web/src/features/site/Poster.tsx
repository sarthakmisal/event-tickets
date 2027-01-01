import { useState } from 'react';
import type { PublicEventDto } from '@et/shared';
import { PosterArt } from './PosterArt';

type PosterEvent = Pick<PublicEventDto, 'id' | 'title' | 'posterUrl'> & { category: string };

/**
 * The event's poster, or (when none was uploaded, or it fails to load) a print for that kind of show,
 * so the catalogue never shows an empty box.
 */
export function Poster({
  event,
  className = '',
  eager = false,
}: {
  event: PosterEvent;
  className?: string;
  /** For the one poster at the top of a page: load it first instead of lazily. */
  eager?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const label = `${event.title} poster`;
  if (event.posterUrl && !broken) {
    return (
      <img
        className={`poster ${className}`}
        src={event.posterUrl}
        alt={label}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        onError={() => setBroken(true)}
      />
    );
  }
  return <PosterArt id={event.id} category={event.category} label={label} className={className} />;
}
