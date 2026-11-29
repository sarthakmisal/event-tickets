import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { hueOf } from '../../lib/format';

/**
 * Every show tints its own pages and tickets. The hue comes from the uploaded poster (its most
 * colourful pixels), or from the event id when there is no poster, so the generated art matches.
 */
const cache = new Map<string, number | null>();

function posterHue(url: string): Promise<number | null> {
  if (cache.has(url)) return Promise.resolve(cache.get(url) ?? null);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('no canvas');
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        // Average hue as a vector, weighted by saturation, so greys and whites don't pull it.
        let x = 0;
        let y = 0;
        let weight = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i]! / 255;
          const g = data[i + 1]! / 255;
          const b = data[i + 2]! / 255;
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const chroma = max - min;
          if (chroma < 0.12 || max < 0.12) continue;
          let h: number;
          if (max === r) h = ((g - b) / chroma) % 6;
          else if (max === g) h = (b - r) / chroma + 2;
          else h = (r - g) / chroma + 4;
          const rad = (h * 60 * Math.PI) / 180;
          x += Math.cos(rad) * chroma;
          y += Math.sin(rad) * chroma;
          weight += chroma;
        }
        const hue =
          weight > 2 ? Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) : null;
        cache.set(url, hue);
        resolve(hue);
      } catch {
        cache.set(url, null);
        resolve(null);
      }
    };
    img.onerror = () => {
      cache.set(url, null);
      resolve(null);
    };
    img.src = url;
  });
}

export function useHue(id: string, posterUrl: string | null): number {
  const fallback = hueOf(id);
  const [hue, setHue] = useState<number>(
    () => (posterUrl ? cache.get(posterUrl) : undefined) ?? fallback,
  );
  useEffect(() => {
    let live = true;
    if (!posterUrl) {
      setHue(fallback);
      return undefined;
    }
    void posterHue(posterUrl).then((h) => live && setHue(h ?? fallback));
    return () => {
      live = false;
    };
  }, [posterUrl, fallback]);
  return hue;
}

export const toneStyle = (hue: number): CSSProperties => ({ ['--h' as string]: hue });
