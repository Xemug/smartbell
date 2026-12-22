import { useMutationState } from '@tanstack/react-query';

import type { QueuedVariables } from './queue';
import { kindFor } from './writes';

/** The writes still waiting to be sent, each named in words. */
export function usePendingWrites(): { id: string; label: string }[] {
  return useMutationState({
    filters: {
      status: 'pending',
      predicate: (mutation) => !!kindFor(mutation.options.mutationKey),
    },
    select: (mutation) => {
      const vars = mutation.state.variables as QueuedVariables;
      return { id: vars.id, label: kindFor(mutation.options.mutationKey)?.describe(vars) ?? '' };
    },
  });
}
