import { useEffect, useRef } from 'react';

import { Button } from './Button';

/** Pulls the next page when it scrolls into view; the button does the same by tap or keyboard. */
export function LoadMore({
  label,
  loading,
  onLoad,
}: {
  label: string;
  loading: boolean;
  onLoad: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const load = useRef(onLoad);
  load.current = onLoad;
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) load.current();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="flex justify-center py-2">
      <Button variant="ghost" loading={loading} onClick={onLoad}>
        {label}
      </Button>
    </div>
  );
}
