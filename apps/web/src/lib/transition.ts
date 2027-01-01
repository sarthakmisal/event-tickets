/** Resolves once React has drawn the next page (or soon after, so nothing can hang). */
const pageDrawn = () =>
  new Promise<void>((resolve) => {
    const done = () => {
      seen.disconnect();
      setTimeout(resolve, 0);
    };
    const seen = new MutationObserver(done);
    seen.observe(document.body, { childList: true, subtree: true });
    setTimeout(done, 150);
  });

/** Runs a page change as a smooth transition where the browser can; otherwise just runs it. */
export function smoothly(change: () => void): void {
  const doc = document as Document & {
    startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<void> };
  };
  if (!doc.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    change();
    return;
  }
  doc
    .startViewTransition(() => {
      const drawn = pageDrawn();
      change();
      return drawn;
    })
    // Skipped transitions (tab hidden, a second tap) still changed the page.
    .finished.catch(() => undefined);
}
