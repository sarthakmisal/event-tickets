import { PAGE_SIZE } from '@et/shared';
import type { PageInfo } from '@et/shared';
import { z } from 'zod';

/** `?page=2` in a list's query string. */
export const pageParam = z.coerce.number().int().min(1).max(100_000).default(1);

export const offsetOf = (page: number): number => (page - 1) * PAGE_SIZE;

export const pageInfo = (total: number, page: number): PageInfo => ({
  total,
  page,
  pageSize: PAGE_SIZE,
});

/** User text used inside LIKE: % and _ are ordinary characters. */
export const likeText = (text: string): string => `%${text.replace(/[\\%_]/g, '\\$&')}%`;
