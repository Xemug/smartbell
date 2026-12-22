import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Avatar } from '../../app/Avatar';
import { useActiveRanch } from '../../app/useActiveRanch';
import { useIsDesktop } from '../../app/useIsDesktop';
import { Banner } from '../../ui/Banner';
import { cx } from '../../ui/cx';
import { toDisplay } from '../../ui/dates';
import { DateRangeField, type IsoRange } from '../../ui/DateRangeField';
import { EmptyState } from '../../ui/EmptyState';
import { IconButton } from '../../ui/IconButton';
import { iconFilter, iconSearch } from '../../ui/icons/glyphs';
import { LoadMore } from '../../ui/LoadMore';
import { Modal } from '../../ui/Modal';
import { Select } from '../../ui/Select';
import { Spinner } from '../../ui/Spinner';
import { TextField } from '../../ui/TextField';
import { groupPath } from '../groups/labels';
import { dayLabel } from '../tasks/taskList';
import {
  groupByDay,
  ranchTime,
  useHistoryPages,
  type HistoryCategory,
  type HistoryFilters,
  type HistoryItem,
  type HistoryUser,
  type Role,
} from './api';

/** The types a rancher can filter by: the ones we write (legacy-2019-web.md §2 drops the rest). */
const CATEGORIES: HistoryCategory[] = ['GANADO', 'USUARIOS', 'SALUD', 'REPORTES', 'RANCHO'];
const ROLES: Role[] = ['DUENO', 'ADMINISTRADOR', 'MEDICO', 'TECNICO_CAMPO', 'NUTRIOLOGO'];
const ALL = 'ALL';
/** As the Vacas search: the list follows the box once typing pauses. */
const SEARCH_DELAY_MS = 300;

// adr 1.7: a bar on the left marks the category; pink for reproduction, inside De Salud.
const REPRODUCTION = new Set([
  'HEAT_IDENTIFIED',
  'HEAT_NOT_OBSERVED',
  'PREGNANCY_DIAGNOSED',
  'PREGNANCY_NEGATIVE',
  'CALVED',
  'ABORTED',
]);
const BAR: Record<HistoryCategory, string> = {
  GANADO: 'bg-info',
  SALUD: 'bg-success',
  RANCHO: 'bg-primary-dark',
  USUARIOS: 'bg-secondary',
  DISPOSITIVOS: 'bg-neutral-3',
  REPORTES: 'bg-neutral-3',
  FINANZAS: 'bg-neutral-3',
};
const barClass = (item: HistoryItem) =>
  REPRODUCTION.has(item.event_key) ? 'bg-heat' : BAR[item.category];

/** Historial de eventos (adr 1.7 mobile, web 1.20): who did what on the ranch, newest first. */
export function HistoryPage() {
  const { t } = useTranslation();
  const { can } = useActiveRanch();
  const desktop = useIsDesktop();
  const [filters, setFilters] = useState<HistoryFilters>({});
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [open, setOpen] = useState<HistoryItem | null>(null);
  const allowed = can('USERS_VIEW');
  const applySearch = (text: string) =>
    setFilters((current) =>
      (current.animal ?? '') === text.trim()
        ? current
        : { ...current, animal: text.trim() || undefined },
    );
  useEffect(() => {
    const timer = setTimeout(() => applySearch(search), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
    // Only a new search string should restart the wait.
  }, [search]);
  const pages = useHistoryPages(filters, allowed);

  if (!allowed) {
    return (
      <div className="mx-auto w-full max-w-6xl p-4">
        <Banner tone="error">{t('history.forbidden')}</Banner>
      </div>
    );
  }

  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const range: IsoRange | null =
    filters.from && filters.to ? { from: filters.from, to: filters.to } : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    applySearch(search); // Enter doesn't wait.
  };
  const pickers = (
    <>
      <DateRangeField
        value={range}
        onChange={(value) => setFilters((f) => ({ ...f, from: value?.from, to: value?.to }))}
        placeholder={t('history.period')}
        label={desktop ? t('history.period') : undefined}
      />
      <Select
        label={t('history.roleLabel')}
        value={filters.role ?? ALL}
        onChange={(value) =>
          setFilters((f) => ({ ...f, role: value === ALL ? undefined : (value as Role) }))
        }
        options={[
          { value: ALL, label: t('history.allUsers') },
          ...ROLES.map((role) => ({ value: role, label: t(`users.roles.${role}`) })),
        ]}
      />
      <Select
        label={t('history.categoryLabel')}
        value={filters.category ?? ALL}
        onChange={(value) =>
          setFilters((f) => ({
            ...f,
            category: value === ALL ? undefined : (value as HistoryCategory),
          }))
        }
        options={[
          { value: ALL, label: t('history.allEvents') },
          ...CATEGORIES.map((category) => ({
            value: category,
            label: t(`history.categories.${category}`),
          })),
        ]}
      />
    </>
  );

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
      <h1 className="text-center ramp-page-title text-primary">{t('history.title')}</h1>

      <div className={cx('flex flex-col gap-3', desktop && 'grid grid-cols-4 items-end')}>
        <form role="search" onSubmit={submit} className="flex items-end gap-2">
          <TextField
            type="search"
            className="flex-1"
            label={desktop ? t('history.searchLabel') : undefined}
            aria-label={t('history.searchLabel')}
            placeholder={t('history.searchPlaceholder')}
            trailingIcon={iconSearch}
            value={search}
            maxLength={60}
            onChange={(event) => setSearch(event.target.value)}
          />
          {!desktop && (
            <IconButton
              icon={iconFilter}
              label={t('history.filters')}
              variant="secondary"
              aria-expanded={showFilters}
              onClick={() => setShowFilters((shown) => !shown)}
            />
          )}
        </form>
        {(desktop || showFilters) && pickers}
      </div>

      {pages.isPending && (
        <div className="flex justify-center p-8">
          <Spinner size={32} />
        </div>
      )}
      {pages.isError && (
        <Banner tone="error">
          {t('history.loadError')}{' '}
          <button type="button" className="underline" onClick={() => void pages.refetch()}>
            {t('history.retry')}
          </button>
        </Banner>
      )}
      {pages.isSuccess && items.length === 0 && (
        <EmptyState illustration="cow-sitted" title={t('history.empty')} />
      )}

      {groupByDay(items).map((group) => {
        const label = dayLabel(group.day);
        return (
          <section key={group.day} aria-label={`${label.lead} ${label.rest}`}>
            <h2 className="border-b-2 border-alternate py-1 type-body-sm text-primary">
              <strong className="type-label-lg">{label.lead}</strong> {label.rest}
            </h2>
            <ul className="flex flex-col gap-2 pt-2">
              {group.items.map((item) => (
                <li key={item.id}>
                  <HistoryRow item={item} onOpen={() => setOpen(item)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {pages.hasNextPage && (
        <LoadMore
          label={t('history.loadMore')}
          loading={pages.isFetchingNextPage}
          onLoad={() => {
            if (!pages.isFetching) void pages.fetchNextPage({ cancelRefetch: false });
          }}
        />
      )}

      <HistoryDetail item={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function userName(user: HistoryUser | null, t: (key: string) => string): string {
  if (!user) return t('history.system');
  return user.name ?? t('history.deletedUser');
}

function HistoryRow({ item, onOpen }: { item: HistoryItem; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-stretch overflow-hidden rounded-md bg-secondary-background text-left shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span aria-hidden className={cx('w-1.5 shrink-0', barClass(item))} />
      <span className="grid flex-1 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 p-3 md:grid-cols-[12rem_10rem_1fr_4rem]">
        <span className="flex items-center gap-2">
          <Avatar photoUrl={item.user?.photo_url} className="size-8" />
          <span className="type-body-md">{userName(item.user, t)}</span>
        </span>
        <span className="justify-self-end type-body-sm text-secondary-text md:order-last">
          {ranchTime(item.created_at)}
        </span>
        <span className="col-span-2 type-label-md text-primary md:col-span-1">
          {t(`history.events.${item.event_key}`)}
        </span>
        <span className="col-span-2 type-body-sm text-secondary-text md:col-span-1">
          {item.text}
        </span>
      </span>
    </button>
  );
}

/** Event_log_card: the entry and what it points at (type A cows, B a group, C users). */
function HistoryDetail({ item, onClose }: { item: HistoryItem | null; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal
      open={item !== null}
      onOpenChange={(next) => !next && onClose()}
      title={
        item ? t('history.detail.title', { event: t(`history.events.${item.event_key}`) }) : ''
      }
      closeButton
    >
      {item && (
        <dl className="flex flex-col gap-2 type-body-md">
          <Row label={t('history.detail.date')}>
            {toDisplay(item.day)} {ranchTime(item.created_at)}
          </Row>
          <Row label={t('history.detail.category')}>{t(`history.categories.${item.category}`)}</Row>
          <Row label={t('history.detail.description')}>{item.text}</Row>
          <Row label={t('history.detail.user')}>
            <UserLine user={item.user} />
          </Row>
          {item.card === 'A' && item.animals.length > 0 && (
            <Row label={t('history.detail.cows')}>
              <ul className="flex flex-col gap-1">
                {item.animals.map((animal) => (
                  <li key={animal.id}>
                    {animal.control_id ? (
                      <Link className="text-info underline" to={`/vacas/${animal.id}`}>
                        {animal.control_id}
                      </Link>
                    ) : (
                      <span className="text-secondary-text">{t('history.detail.goneAnimal')}</span>
                    )}
                  </li>
                ))}
              </ul>
            </Row>
          )}
          {item.card === 'B' && (item.group || item.ranch) && (
            <Row label={t(item.group ? 'history.detail.group' : 'history.detail.ranch')}>
              {item.group?.id ? (
                <Link className="text-info underline" to={groupPath(item.group.id)}>
                  {item.group.name}
                </Link>
              ) : (
                (item.group?.name ?? item.ranch)
              )}
            </Row>
          )}
          {item.card === 'C' && item.users.length > 0 && (
            <Row label={t('history.detail.users')}>
              <ul className="flex flex-col gap-2">
                {item.users.map((user) => (
                  <li key={user.id}>
                    <UserLine user={user} />
                  </li>
                ))}
              </ul>
            </Row>
          )}
        </dl>
      )}
    </Modal>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-neutral-2 pb-2">
      <dt className="type-label-md text-primary">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function UserLine({ user }: { user: HistoryUser | null }) {
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-2">
      <Avatar photoUrl={user?.photo_url} className="size-8" />
      {userName(user, t)}
      {user?.role && (
        <span className="type-body-sm text-secondary-text">· {t(`users.roles.${user.role}`)}</span>
      )}
    </span>
  );
}
