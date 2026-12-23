import { useMutation, useQuery } from '@tanstack/react-query';

import { api } from '../../../api/client';
import type { components } from '../../../api/schema';
import { ApiError } from '../../animals/list/api';
import { fail as failWithCode } from '../../milk/api';
import type { ReportFilters } from './filters';

export type BasicReport = components['schemas']['BasicReportOut'];
export type Kpi = components['schemas']['KpiOut'];
export type KpiKey = components['schemas']['KpiKey'];
export type ReportFormat = components['schemas']['ReportFormat'];

/** A 5xx is always `http_5xx`, whatever its body says: the offline rules read it as "no answer". */
export function fail(error: unknown, response: Response): never {
  if (response.status >= 500) throw new ApiError(`http_${response.status}`);
  return failWithCode(error, response);
}

// Reports are kept on the device. Bump when the page needs a field that older saved ones lack.
const SHAPE = 3;

export const reportKeys = {
  all: ['reports'] as const,
  // Without a period the server answers with this month so far, so that one is another report each
  // day. A chosen period is not: saved yesterday, it still opens today without signal.
  basic: (filters: ReportFilters, today: string) =>
    ['reports', 'basic', filters, filters.start ? null : today, SHAPE] as const,
  series: (period: BasicReport['period'], category: BasicReport['category']) =>
    ['reports', 'series', period, category, SHAPE] as const,
};

/**
 * Every Básico KPI for the filters. While another category of the same period loads, the last answer
 * stays as a placeholder, so the counters don't blink: they are the period's, whichever category is
 * chosen. Its KPIs must not be shown as the new ones.
 */
export function useBasicReport(filters: ReportFilters, today: string) {
  return useQuery({
    queryKey: reportKeys.basic(filters, today),
    placeholderData: (last: BasicReport | undefined, lastQuery) => {
      const before = lastQuery?.queryKey[2];
      const samePeriod = before?.start === filters.start && before?.end === filters.end;
      return samePeriod ? last : undefined;
    },
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/reports/basic', {
        params: {
          query: { start: filters.start, end: filters.end, category: filters.category },
        },
      });
      if (!data) fail(error, response);
      return data;
    },
  });
}

/** The name the API gave the file. A cross-origin API hides the header, hence the fallback. */
function fileName(response: Response, report: BasicReport, format: ReportFormat): string {
  const named = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '');
  const extension = format === 'pdf' ? 'pdf' : 'xlsx';
  return named?.[1] ?? `reporte-${report.period.start}-a-${report.period.end}.${extension}`;
}

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Safari reads the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Downloads the report on screen: its own period and category, not the filters' defaults. */
export function useDownloadReport() {
  return useMutation({
    mutationFn: async ({ report, format }: { report: BasicReport; format: ReportFormat }) => {
      const { data, error, response } = await api.GET('/api/reports/basic/export', {
        params: { query: { format, ...report.period, category: report.category } },
        parseAs: 'blob',
      });
      if (!data) fail(error, response);
      saveFile(data as unknown as Blob, fileName(response, report, format));
    },
  });
}
