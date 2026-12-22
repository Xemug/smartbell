import type { UseQueryResult } from '@tanstack/react-query';
import { useRef } from 'react';

import { noAnswer } from './errors';
import { useOnline } from './useOnline';

/**
 * Whether the server can't answer this query, so the screen reads what the device keeps: no signal,
 * or a request that got no answer. When the signal returns it stays true until the server has
 * answered; otherwise what is on screen would give way to a spinner.
 */
export function useUnreachable({
  failureReason,
  fetchStatus,
}: Pick<UseQueryResult, 'failureReason' | 'fetchStatus'>): boolean {
  const online = useOnline();
  const unreachable = useRef(false);
  if (!online || noAnswer(failureReason)) unreachable.current = true;
  else if (fetchStatus === 'idle') unreachable.current = false;
  return unreachable.current;
}
