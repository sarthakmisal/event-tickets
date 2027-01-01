import type { MouseEvent, ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { smoothly } from '../../lib/transition';

/** Link to a show. The poster inside it (marked `data-poster`) travels to the show's page. */
export function ShowLink({
  id,
  className,
  children,
}: {
  id: string;
  className?: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
      return;
    e.preventDefault();
    const poster = e.currentTarget.querySelector<HTMLElement>('[data-poster]');
    if (poster) poster.style.viewTransitionName = 'poster';
    smoothly(() => navigate(`/e/${id}`));
  };
  return (
    <Link to={`/e/${id}`} className={className} onClick={go}>
      {children}
    </Link>
  );
}
