import { useQuery } from '@tanstack/react-query';

import { api } from '../../../api/client';
import type { components } from '../../../api/schema';
import { fail, reportKeys, type BasicReport } from '../overview/api';

export type BasicSeries = components['schemas']['BasicSeriesOut'];

/** Every KPI along the report's period. One answer serves every detail, so opening one saves the
 * trends of all for when there is no signal. */
export function useBasicSeries({ period, category }: BasicReport) {
  return useQuery({
    queryKey: reportKeys.series(period, category),
    // Going from one detail to the next asks once; recording an event still marks it old.
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/reports/basic/series', {
        params: { query: { ...period, category } },
      });
      if (!data) fail(error, response);
      return data;
    },
  });
}
