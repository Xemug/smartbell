import { differenceInCalendarDays, differenceInMonths, format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';

import { toDisplay } from '../../../ui/dates';
import type { AnimalDetail, AnimalEvent } from './api';

/** The words the copy uses for this animal ("La vaca 00001…"). */
export type Noun = 'vaca' | 'vaquilla' | 'toro' | 'becerro' | 'novillo';
export const nounOf = (animal: Pick<AnimalDetail, 'kind'>): Noun =>
  animal.kind.toLowerCase() as Noun;

/** "entre los días 12 al 18 de septiembre de 2025", or across months and years. */
export function windowText(startIso: string, endIso: string): string {
  const start = parseISO(startIso);
  const end = parseISO(endIso);
  const day = (date: Date, pattern: string) => format(date, pattern, { locale: es });
  if (start.getFullYear() !== end.getFullYear())
    return `entre el ${day(start, "d 'de' MMMM 'de' yyyy")} y el ${day(end, "d 'de' MMMM 'de' yyyy")}`;
  if (start.getMonth() !== end.getMonth())
    return `entre el ${day(start, "d 'de' MMMM")} y el ${day(end, "d 'de' MMMM 'de' yyyy")}`;
  return `entre los días ${day(start, 'd')} al ${day(end, "d 'de' MMMM 'de' yyyy")}`;
}

/** "18 de junio de 2025". A timestamp is read in local time, so the day is the user's. */
export const longDate = (iso: string): string =>
  format(parseISO(iso), "d 'de' MMMM 'de' yyyy", { locale: es });

export type BannerTone = 'info' | 'warning' | 'error';
export interface ProfileBanner {
  /** Under `profile.banners` in the catalog. */
  key:
    | 'removed'
    | 'sickToday'
    | 'sick'
    | 'withdrawal'
    | 'calvingLate'
    | 'calving'
    | 'pregnancyCheck'
    | 'heat'
    | 'calfPending';
  tone: BannerTone;
  params: Record<string, string | number>;
  /** A calfPending banner's calving (ISO): there is one banner per unregistered calf. */
  calvedOn?: string;
}

/**
 * What the profile tells the farmer before anything else: a sick animal first (don't milk her),
 * then the date windows the repro engine projects, in the order they'd be acted on.
 */
export function profileBanners(animal: AnimalDetail, today: Date): ProfileBanner[] {
  const noun = nounOf(animal);
  if (animal.status === 'REMOVED') {
    return [
      {
        key: 'removed',
        tone: 'info',
        params: {
          noun,
          reason: animal.removed_reason ?? '',
          date: animal.removed_at ? longDate(animal.removed_at) : '',
        },
      },
    ];
  }
  const banners: ProfileBanner[] = [];
  if (animal.is_sick) {
    const days = animal.sick_since
      ? differenceInCalendarDays(today, parseISO(animal.sick_since))
      : 0;
    banners.push(
      days > 0
        ? { key: 'sick', tone: 'error', params: { noun, count: days } }
        : { key: 'sickToday', tone: 'error', params: { noun } },
    );
  }
  // Treated but not sick (a dirty heat's treatment, §3.14): her milk is still out of production
  // until the withdrawal ends. A sick animal's banner already says not to milk her.
  const withdrawal = animal.milk_withdrawal_until;
  if (!animal.is_sick && withdrawal && withdrawal >= format(today, 'yyyy-MM-dd'))
    banners.push({
      key: 'withdrawal',
      tone: 'error',
      params: { noun, date: longDate(withdrawal) },
    });
  const { calving, pregnancy_check: check, next_heat: heat } = animal.projection;
  if (calving) {
    const late = differenceInCalendarDays(today, parseISO(calving.end)) > 0;
    banners.push({
      key: late ? 'calvingLate' : 'calving',
      tone: late ? 'warning' : 'info',
      params: { window: windowText(calving.start, calving.end) },
    });
  }
  if (check)
    banners.push({
      key: 'pregnancyCheck',
      tone: 'info',
      params: { window: windowText(check.start, check.end) },
    });
  if (heat)
    banners.push({
      key: 'heat',
      tone: 'info',
      params: { window: windowText(heat.start, heat.end) },
    });
  // "Registrar la vaquilla correspondiente": one per calving saved with "Registrar después",
  // newest first, so an older unregistered calf isn't hidden by a newer calving.
  for (const calvedOn of [...animal.projection.pending_calvings].reverse())
    banners.push({
      key: 'calfPending',
      tone: 'warning',
      params: { date: longDate(calvedOn) },
      calvedOn,
    });
  return banners;
}

/** Cows show DEL; heifers, calves and bulls show their age instead (domain-model §3.1). */
export const showsDel = (animal: Pick<AnimalDetail, 'kind'>) => animal.kind === 'VACA';

export const ageInMonths = (animal: Pick<AnimalDetail, 'birth_date'>, today: Date) =>
  differenceInMonths(today, parseISO(animal.birth_date));

export interface Weighing {
  kg: number;
  on: string;
  /** The event behind it, when it came from the bitácora (the registry's milestones have none). */
  event?: AnimalEvent;
}

/** Weighings from the bitácora, newest first. */
export function weighings(events: AnimalEvent[]): Weighing[] {
  return events
    .filter((event) => event.type === 'WEIGHT' && typeof event.payload.kg === 'number')
    .map((event) => ({ kg: event.payload.kg as number, on: event.occurred_on, event }));
}

/** The latest known weight: the last weighing, else the latest registry milestone. */
export function currentWeight(animal: AnimalDetail, events: AnimalEvent[]): number | null {
  const last = weighings(events)[0];
  if (last) return last.kg;
  return animal.weight_one_year_kg ?? animal.weight_weaning_kg ?? animal.weight_birth_kg ?? null;
}

export interface Diet {
  diet: string;
  dietType: string | null;
  dailyKg: number | null;
  dailyCost: number | null;
  since: string;
  eventId: string;
  /** A DIET_CHANGE of its own; false for one made alongside an illness or accident, which goes
   * with that event (deleting it would delete the illness too). */
  own: boolean;
}

/** The diet details an event carries: its own (DIET_CHANGE) or one made alongside an illness. */
export function dietOf(event: AnimalEvent): Omit<Diet, 'since' | 'eventId' | 'own'> | null {
  const details =
    event.type === 'DIET_CHANGE'
      ? event.payload
      : (event.payload.diet_change as Record<string, unknown> | null | undefined);
  if (!details || typeof details.diet !== 'string') return null;
  return {
    diet: details.diet,
    dietType: typeof details.diet_type === 'string' ? details.diet_type : null,
    dailyKg: typeof details.daily_kg === 'number' ? details.daily_kg : null,
    dailyCost: typeof details.daily_cost === 'number' ? details.daily_cost : null,
  };
}

/** Diet changes, newest first. */
export function dietHistory(events: AnimalEvent[]): Diet[] {
  return events.flatMap((event) => {
    const diet = dietOf(event);
    return diet
      ? [
          {
            ...diet,
            since: event.occurred_on,
            eventId: event.id,
            own: event.type === 'DIET_CHANGE',
          },
        ]
      : [];
  });
}

/** The bitácora's Tipo column and its filter chips. */
export const EVENT_CATEGORIES = [
  'reproduccion',
  'salud',
  'dieta',
  'vacunas',
  'potrero',
  'desarrollo',
  'alta',
  'baja',
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

const CATEGORY_OF: Record<AnimalEvent['type'], EventCategory> = {
  HEAT: 'reproduccion',
  PREGNANCY_CHECK: 'reproduccion',
  CALVING: 'reproduccion',
  ABORTION: 'reproduccion',
  ILLNESS: 'salud',
  ACCIDENT: 'salud',
  MEDICAL_TREATMENT: 'salud',
  TREATMENT_FOLLOWUP: 'salud',
  DIET_CHANGE: 'dieta',
  VACCINATION: 'vacunas',
  GROUP_CHANGE: 'potrero',
  WEIGHT: 'desarrollo',
  ALTA: 'alta',
  REMOVAL: 'baja',
};
/** A late calf registration row is the calf's ALTA, but on her bitácora it's about her calving. */
export const categoryOf = (event: Pick<AnimalEvent, 'type' | 'late_calf'>): EventCategory =>
  event.late_calf ? 'reproduccion' : CATEGORY_OF[event.type];

/**
 * The i18n key (under `profile.events`) and params for the Evento column. Each type has a
 * plain label; the repro and health types name what happened.
 */
export function eventLabel(event: AnimalEvent): { key: string; params?: Record<string, string> } {
  const p = event.payload as Record<string, unknown>;
  const str = (value: unknown) => (typeof value === 'string' ? value : '');
  // Founder decision (option B): a calf from an earlier calving registered on a later day. The
  // row is the calf's own ALTA, so its sex picks vaquilla or becerro.
  if (event.late_calf)
    return {
      key: `lateCalf.${p.sex === 'MACHO' ? 'MACHO' : 'HEMBRA'}`,
      params: { date: toDisplay(event.late_calf.calved_on) },
    };
  switch (event.type) {
    case 'HEAT':
      return { key: `heat.${str(p.outcome)}` };
    case 'PREGNANCY_CHECK':
      return { key: `pregnancy.${str(p.result)}` };
    case 'CALVING':
      // event-flows 1.15: a calf skipped with "Registrar después" says so.
      return {
        key: `${p.calf_registered === false ? 'calvingNoCalf' : 'calving'}.${str(p.timing)}`,
      };
    case 'ABORTION':
      // domain-model §3.9: the API's class, from the service in force when she lost it.
      if (event.loss === 'EARLY_EMBRYONIC_DEATH' || event.loss === 'CALVING')
        return { key: `loss.${event.loss}` };
      return { key: `abortion.${str(p.kind)}` };
    case 'ILLNESS':
      return { key: 'illness', params: { illness: str(p.illness) } };
    case 'TREATMENT_FOLLOWUP':
      return { key: `followup.${str(p.outcome)}` };
    case 'DIET_CHANGE':
      return { key: 'diet', params: { diet: str(p.diet) } };
    case 'WEIGHT':
      return { key: 'weight', params: { kg: String(p.kg ?? '') } };
    case 'REMOVAL':
      return { key: 'removal', params: { reason: str(p.reason) } };
    default:
      return { key: event.type };
  }
}

export interface BitacoraFilter {
  categories: EventCategory[];
  from: string | null;
  to: string | null;
}

export const NO_FILTER: BitacoraFilter = { categories: [], from: null, to: null };

export function filterEvents(events: AnimalEvent[], filter: BitacoraFilter): AnimalEvent[] {
  return events.filter(
    (event) =>
      (filter.categories.length === 0 || filter.categories.includes(categoryOf(event))) &&
      (!filter.from || event.occurred_on >= filter.from) &&
      (!filter.to || event.occurred_on <= filter.to),
  );
}

/** A bull kept only as semen lives on the ranch as a name on the straws: no bitácora, diet or
 * health to follow, only the cows he served. */
export const semenOnly = (animal: AnimalDetail) => animal.bull_availability === 'SEMEN';

export const RECORD_TABS = ['bitacora', 'produccion', 'servicios', 'peso', 'dieta'] as const;
export type RecordTab = (typeof RECORD_TABS)[number];

/** The tabs this animal has: litres are a cow's, services a bull's. */
export function recordTabs(animal: AnimalDetail): RecordTab[] {
  if (semenOnly(animal)) return ['servicios'];
  return animal.sex === 'MACHO'
    ? ['bitacora', 'servicios', 'peso', 'dieta']
    : ['bitacora', 'produccion', 'peso', 'dieta'];
}

/** The last repro milestone the Reproducción card shows, by sex and state. */
export function reproMilestone(
  animal: AnimalDetail,
): { key: 'lastCalving' | 'lastService'; date: string } | null {
  if (animal.sex === 'MACHO') return null;
  // A milking cow counts from her calving; otherwise the last service matters (V 4048-10361).
  if (animal.lactation_state === 'LACTANDO' && animal.last_calving_date)
    return { key: 'lastCalving', date: animal.last_calving_date };
  if (animal.last_service_date) return { key: 'lastService', date: animal.last_service_date };
  return animal.last_calving_date ? { key: 'lastCalving', date: animal.last_calving_date } : null;
}

export interface Treatment {
  type: string;
  /** The drug given with a surgery. */
  alsoType: string | null;
  corticoidSubtype: string | null;
  presentation: string;
  startDate: string;
  durationDays: number;
  /** Null: nobody said, so the engine used the treatment's default (domain-model §3.6). */
  withdrawalDays: number | null;
}

/**
 * The treatment an event recorded: a medicated dirty heat, an illness, an accident or a medical
 * treatment carry `treatment`; a follow-up that changed it carries `new_treatment`.
 */
export function treatmentOf(event: AnimalEvent): Treatment | null {
  const raw = (event.payload.treatment ?? event.payload.new_treatment) as
    Record<string, unknown> | null | undefined;
  if (!raw || typeof raw.type !== 'string') return null;
  return {
    type: raw.type,
    alsoType: typeof raw.also_type === 'string' ? raw.also_type : null,
    corticoidSubtype: typeof raw.corticoid_subtype === 'string' ? raw.corticoid_subtype : null,
    presentation: typeof raw.presentation === 'string' ? raw.presentation : '',
    startDate: typeof raw.start_date === 'string' ? raw.start_date : event.occurred_on,
    durationDays: typeof raw.duration_days === 'number' ? raw.duration_days : 0,
    withdrawalDays: typeof raw.withdrawal_days === 'number' ? raw.withdrawal_days : null,
  };
}

/** A medical treatment recorded with no drug (ID03, event-flows 1.8): its kind and days. */
export interface KindTreatment {
  kind: string;
  startDate: string;
  /** Null: nobody said, so the engine used the kind's default, or the maximum (§3.6). */
  withdrawalDays: number | null;
}

/** The kind block of a medical treatment without a `treatment`; null for every other event. */
export function kindTreatmentOf(event: AnimalEvent): KindTreatment | null {
  const p = event.payload as Record<string, unknown>;
  if (event.type !== 'MEDICAL_TREATMENT' || p.treatment || typeof p.kind !== 'string') return null;
  return {
    kind: p.kind,
    startDate: typeof p.start_date === 'string' ? p.start_date : event.occurred_on,
    withdrawalDays: typeof p.withdrawal_days === 'number' ? p.withdrawal_days : null,
  };
}
