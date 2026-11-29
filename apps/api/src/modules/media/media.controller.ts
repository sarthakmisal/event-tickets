import express, { Router } from 'express';
import { MAX_MEDIA_BYTES } from '@et/shared';
import type { Db } from '../../db/schema';
import { badRequest, notFound } from '../../shared/errors';
import { idParam } from '../../shared/http';
import type { RequestHandler } from 'express';
import { actorOf, requireRole } from '../auth/auth.middleware';

/** Recognises the image by its first bytes; the declared Content-Type is not trusted. */
export function sniffImage(bytes: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return 'image/png';
  }
  if (
    bytes.length > 12 &&
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Event posters and banners. Stored in Postgres so any host serves them (no disk needed); served with
 * year-long immutable caching because an id never changes content.
 * Mounted before the JSON parser: uploads are the raw image bytes.
 */
export function createMediaRouter(db: Db, guard: RequestHandler[]) {
  const router = Router();

  router.get('/:id', async (req, res) => {
    const id = idParam(req);
    if (req.get('if-none-match') === `"${id}"`) {
      res.status(304).end();
      return;
    }
    const media = await db
      .selectFrom('media')
      .select(['content_type', 'bytes'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!media) throw notFound('Image');
    res
      .set({
        'Content-Type': media.content_type,
        'Cache-Control': 'public, max-age=31536000, immutable',
        ETag: `"${id}"`,
        'Cross-Origin-Resource-Policy': 'cross-origin',
      })
      .send(media.bytes);
  });

  router.post(
    '/',
    ...guard,
    requireRole('OWNER', 'ORGANISER'),
    express.raw({ type: () => true, limit: MAX_MEDIA_BYTES }),
    async (req, res) => {
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const type = sniffImage(bytes);
      if (!type) throw badRequest('Upload a JPG, PNG or WebP image');
      const actor = actorOf(req);
      const row = await db
        .insertInto('media')
        .values({
          organiser_id: actor.organiserId,
          content_type: type,
          bytes,
          size: bytes.length,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      res.status(201).json({ media: { id: row.id, url: `/api/media/${row.id}` } });
    },
  );

  return router;
}
