import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { Icon } from '../../components/Icon';

/** Dialog for the public site: Escape and the backdrop close it, focus moves inside and comes back. */
export function SiteModal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('[data-autofocus], button, a, input')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-scroll');
      before?.focus();
    };
  }, [onClose]);
  return createPortal(
    <div className="site smodal-root">
      <div className="smodal-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div
          className={`smodal${wide ? ' is-wide' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={id}
          ref={box}
        >
          <div className="smodal-head">
            <h2 id={id}>{title}</h2>
            <button type="button" className="smodal-x" onClick={onClose} aria-label="Close">
              <Icon name="x" />
            </button>
          </div>
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
