import { useState } from 'react';
import type { PublicEventDto } from '@et/shared';
import { hueOf } from '../../lib/format';

type PosterEvent = Pick<PublicEventDto, 'id' | 'title' | 'category' | 'posterUrl'> & {
  startsAt?: string;
};

const dayNum = new Intl.DateTimeFormat('en-IN', { day: 'numeric', timeZone: 'Asia/Kolkata' });
const monthName = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' });

/**
 * The event's poster, or (when none was uploaded, or it fails to load) a typographic poster generated
 * from the title in a colour unique to the event, so the catalogue never shows an empty box.
 */
export function Poster({ event, className = '' }: { event: PosterEvent; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (event.posterUrl && !broken) {
    return (
      <img
        className={`poster ${className}`}
        src={event.posterUrl}
        alt={`${event.title} poster`}
        loading="lazy"
        decoding="async"
        onError={() => setBroken(true)}
      />
    );
  }
  const hue = hueOf(event.id);
  return (
    <div
      className={`poster poster-art ${className}`}
      style={{ ['--h' as string]: hue, ['--h2' as string]: (hue + 48) % 360 }}
      role="img"
      aria-label={`${event.title} poster`}
    >
      <span className="poster-art-top">
        <span className="poster-art-cat">{event.category}</span>
        {event.startsAt && (
          <span className="poster-art-date">
            <b>{dayNum.format(new Date(event.startsAt))}</b>
            {monthName.format(new Date(event.startsAt))}
          </span>
        )}
      </span>
      <span className="poster-art-title">{event.title}</span>
    </div>
  );
}

/** Backdrop image for heroes: the banner, else the poster (blurred by CSS), else generated colour. */
export function backdropOf(e: Pick<PublicEventDto, 'id' | 'bannerUrl' | 'posterUrl'>) {
  const hue = hueOf(e.id);
  return {
    image: e.bannerUrl ?? e.posterUrl,
    wide: e.bannerUrl !== null,
    style: { ['--h' as string]: hue, ['--h2' as string]: (hue + 48) % 360 },
  };
}
