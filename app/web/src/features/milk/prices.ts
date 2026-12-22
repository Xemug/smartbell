import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { fail, milkKeys } from './api';

export type MilkPrice = components['schemas']['MilkPriceOut'];

/** The form's values: a new price, or `original` being corrected. */
export interface PriceDraft {
  original?: MilkPrice;
  date: string;
  price: string;
}

const priceKey = [...milkKeys.all, 'prices'] as const;

/** Every price per litre of the ranch, newest first. Needs FINANCES. */
export function useMilkPrices() {
  return useQuery({
    queryKey: priceKey,
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/milk/prices');
      if (!data) fail(error, response);
      return data;
    },
  });
}

/** The price that applies on `day`: the latest on or before it (the server's `price_on`). */
export const priceOn = (prices: MilkPrice[], day: string): MilkPrice | undefined =>
  prices.find((price) => price.effective_on <= day);

/** Adds a price (a day that has one is updated), or corrects `original`, sending its day only if
 * it changed: another device may have moved it since. Prices aren't
 * queued offline: `always` makes a save without signal fail at once instead of being held and
 * sent later unasked. */
export function useSavePrice() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ original, date, price }: PriceDraft) => {
      const { data, error, response } = original
        ? await api.PATCH('/api/milk/prices/{price_id}', {
            params: { path: { price_id: original.id } },
            body: {
              price_per_liter: price,
              ...(date !== original.effective_on && { effective_on: date }),
            },
          })
        : await api.POST('/api/milk/prices', {
            body: { effective_on: date, price_per_liter: price },
          });
      if (!data) fail(error, response);
      return data;
    },
    // Not awaited: the save's outcome must not wait for the list, which can hang without signal.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: priceKey }),
  });
}

export function useDeletePrice() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async (id: string) => {
      const { error, response } = await api.DELETE('/api/milk/prices/{price_id}', {
        params: { path: { price_id: id } },
      });
      if (!response.ok) fail(error, response);
    },
    // Not awaited: the save's outcome must not wait for the list, which can hang without signal.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: priceKey }),
  });
}
