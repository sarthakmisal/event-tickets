import { useCallback, useEffect, useRef, useState } from 'react';
import type { SiteInfoDto } from '@et/shared';
import { api, ApiError, demo } from './api';

export interface Query<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

export const errorMessage = (e: unknown): string =>
  e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong';

/** Loads data, reloads when `deps` change, optionally polls, and (in the demo) when the demo clock/toggles change. */
export function useQuery<T>(
  fetcher: () => Promise<T>,
  deps: unknown[],
  pollMs?: number,
  /** Shown at once while the fresh copy loads. */
  initial?: T,
): Query<T> {
  const [data, setData] = useState<T | undefined>(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const alive = useRef(true);

  const run = useCallback(() => {
    fetchRef.current().then(
      (value) => alive.current && (setData(value), setError(null), setLoading(false)),
      (e: unknown) => alive.current && (setError(errorMessage(e)), setLoading(false)),
    );
  }, []);

  useEffect(() => {
    alive.current = true;
    setLoading(true);
    run();
    // Poll only while the tab is visible, and catch up as soon as it becomes visible again.
    const timer = pollMs ? setInterval(() => !document.hidden && run(), pollMs) : undefined;
    const onVisible = () => !document.hidden && pollMs && run();
    document.addEventListener('visibilitychange', onVisible);
    const unsubscribe = demo?.subscribe(run);
    return () => {
      alive.current = false;
      if (timer) clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribe?.();
    };
  }, [...deps, pollMs]);

  return { data, error, loading, reload: run };
}

let sitePromise: Promise<SiteInfoDto> | null = null;

/** The business behind the site (name, contact, whether email works). Loaded once per visit. */
export function useSite(): SiteInfoDto | null {
  const [site, setSite] = useState<SiteInfoDto | null>(null);
  useEffect(() => {
    sitePromise ??= api.public.site().catch((e: unknown) => {
      sitePromise = null;
      throw e;
    });
    let live = true;
    sitePromise.then((s) => live && setSite(s)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return site;
}
