import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';

import { HOME_PATH } from '../../../app/navigation';
import { useActiveRanch } from '../../../app/useActiveRanch';
import { useIsDesktop } from '../../../app/useIsDesktop';
import { useOnline } from '../../../offline/useOnline';
import { Button } from '../../../ui/Button';
import { todayIso } from '../../../ui/dates';
import { useTaskPages } from '../../tasks/api';
import { isHeatTask } from '../../tasks/taskList';
import { useTaskEvent } from '../../tasks/useTaskEvent';
import { useDemoRanch } from '../demo/useDemoRanch';
import { endTour, finishTour, goToStop, pauseTour, STOPS, useTour, type StopId } from './tourState';

/**
 * The walkthrough of the demo ranch: a card over the page, with the part it talks about outlined
 * (index.css, by `data-tour`). It traps no focus, so the app stays usable beside it: the last stop is
 * recording a real event. On a phone it only takes the place of Tareas' own bar.
 */
export function Tour() {
  const { activeRanch } = useActiveRanch();
  // Remounted per ranch: leaving the demo leaves nothing of the tour behind.
  return activeRanch.is_demo ? <DemoTour key={activeRanch.id} ranchId={activeRanch.id} /> : null;
}

function DemoTour({ ranchId }: { ranchId: string }) {
  const { status, stop } = useTour(ranchId);
  if (status === 'running') return <Stops ranchId={ranchId} saved={stop} />;
  if (status === 'recorded' || status === 'queued') {
    return <Ending queued={status === 'queued'} onClose={() => finishTour(ranchId)} />;
  }
  return null;
}

function Stops({ ranchId, saved }: { ranchId: string; saved: StopId }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const desktop = useIsDesktop();
  const stops = STOPS.filter((stop) => desktop || !('desktopOnly' in stop));
  // Left at the donut and resumed on a phone: on to the next one it has.
  const from = STOPS.findIndex((stop) => stop.id === saved);
  const stop = stops.find((each) => STOPS.indexOf(each) >= from) ?? STOPS[0];
  const position = stops.indexOf(stop);
  const next = stops[position + 1];
  const here = pathname === stop.path;
  // Off the stop's screen for longer than the move to it takes: the farmer went elsewhere.
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (here) return setAway(false);
    const timer = setTimeout(() => setAway(true), 400);
    return () => clearTimeout(timer);
  }, [here]);

  // The outline follows this attribute, whatever the page renders or renders again meanwhile.
  useEffect(() => {
    if (!here) return;
    const root = document.documentElement;
    root.dataset.tourStop = stop.id;
    // After the page is laid out, and after the router's own scroll.
    const frame = requestAnimationFrame(() =>
      document.querySelector(`[data-tour~="${stop.id}"]`)?.scrollIntoView?.({ block: 'start' }),
    );
    return () => {
      cancelAnimationFrame(frame);
      delete root.dataset.tourStop;
    };
  }, [here, stop.id]);

  if (!here) {
    if (!away) return null;
    return (
      <Shell title={t('demo.tour.away')} step="away">
        <Button variant="ghost" onClick={() => pauseTour(ranchId)}>
          {t('demo.tour.skip')}
        </Button>
        <Button onClick={() => navigate(stop.path)}>{t('demo.tour.back')}</Button>
      </Shell>
    );
  }
  return (
    <Shell
      title={t(`demo.tour.${stop.id}.title`)}
      body={t(`demo.tour.${stop.id}.body`)}
      count={t('demo.tour.count', { n: position + 1, total: stops.length })}
      step={stop.id}
    >
      <Button variant="ghost" onClick={() => pauseTour(ranchId)}>
        {t('demo.tour.skip')}
      </Button>
      {next ? (
        <Button
          onClick={() => {
            goToStop(ranchId, next.id);
            if (next.path !== stop.path) navigate(next.path);
          }}
        >
          {t('demo.tour.next')}
        </Button>
      ) : (
        <RecordHeat onFinish={() => endTour(ranchId)} />
      )}
    </Shell>
  );
}

/** Opens the outlined task's form, as tapping it would. */
function RecordHeat({ onFinish }: { onFinish: () => void }) {
  const { t } = useTranslation();
  const online = useOnline();
  const { tasks, isPending, isError, refetch } = useTaskPages({ type: 'today' }, todayIso());
  const record = useTaskEvent();
  const task = tasks.find(isHeatTask);
  if (isPending) return <Button loading>{t('demo.tour.event.action')}</Button>;
  if (isError) return <Button onClick={() => void refetch()}>{t('tasks.retry')}</Button>;
  // A sample herd opened days ago may have no heat left to watch.
  if (!task?.animal_id || !online) {
    return <Button onClick={onFinish}>{t('demo.tour.finish')}</Button>;
  }
  const animalId = task.animal_id;
  return (
    <Button
      // `heatRecorded` ends the tour, as it does when the task itself is tapped.
      onClick={() => void record(task, animalId, 'HEAT')}
    >
      {t('demo.tour.event.action')}
    </Button>
  );
}

function Ending({ queued, onClose }: { queued: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { setActiveRanch } = useActiveRanch();
  const { own } = useDemoRanch();
  const online = useOnline();
  return (
    <Shell
      title={t('demo.tour.end.title')}
      body={t(queued ? 'demo.tour.end.queued' : 'demo.tour.end.body')}
      step="end"
    >
      <Button variant="ghost" onClick={onClose}>
        {t('demo.tour.end.stay')}
      </Button>
      {own && (
        <Button
          disabled={!online}
          title={online ? undefined : t('offline.needsSignal')}
          onClick={() => {
            onClose();
            setActiveRanch(own.id);
            navigate(HOME_PATH);
          }}
        >
          {t('demo.banner.leave')}
        </Button>
      )}
    </Shell>
  );
}

function Shell({
  title,
  body,
  count,
  step,
  children,
}: {
  title: string;
  body?: string;
  count?: string;
  /** Focus goes to the title at each new one, so a screen reader reads it. */
  step: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [step]);
  // index.css makes room on a phone: the snackbar goes over the card, the page's own bar goes.
  useEffect(() => {
    document.documentElement.dataset.tourCard = '';
    return () => {
      delete document.documentElement.dataset.tourCard;
    };
  }, []);
  return (
    <>
      {/* Lets the end of the page scroll clear of the card. */}
      <div aria-hidden className="h-64" />
      <section
        aria-label={t('demo.tour.label')}
        className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 flex flex-col gap-2 rounded-moon-i-md border-2 border-primary bg-neutral-1 p-4 text-primary-text shadow-moon-lg lg:inset-x-auto lg:bottom-6 lg:right-6 lg:w-96"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 ref={heading} tabIndex={-1} className="text-primary outline-none type-label-lg">
            {title}
          </h2>
          {count && <span className="shrink-0 text-secondary-text type-body-sm">{count}</span>}
        </div>
        {body && <p className="type-body-md">{body}</p>}
        <div className="flex flex-wrap justify-end gap-2">{children}</div>
      </section>
    </>
  );
}
