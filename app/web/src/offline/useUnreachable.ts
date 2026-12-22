import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { noAnswer } from './errors';
import { useOnline } from './useOnline';

/** With one bar of signal a request can hang: after this long, what the device keeps is shown. */
const SLOW = 5000;

/**
 * Whether the server can't answer this query, so the screen reads what the device keeps: no signal,
 * a request that got no answer, or one that is taking too long. When the signal returns it stays
 * true until the server has answered; otherwise what is on screen would give way to a spinner.
 */
export function useUnreachable({
  failureReason,
  fetchStatus,
}: Pick<UseQueryResult, 'failureReason' | 'fetchStatus'>): boolean {
  const online = useOnline();
  const unreachable = useRef(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (fetchStatus !== 'fetching') return;
    const timer = setTimeout(() => setSlow(true), SLOW);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [fetchStatus]);
  if (!online || slow || noAnswer(failureReason)) unreachable.current = true;
  else if (fetchStatus === 'idle') unreachable.current = false;
  return unreachable.current;
}
