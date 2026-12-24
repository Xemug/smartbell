import { useSearchParams } from 'react-router-dom';

/** What each count of the board opens, by the slug it has in the address (`?ver=enfermas`). */
export const BOARD_VIEWS = {
  first: 'celo-hoy',
  later: 'celo-seguimiento',
  days_open: 'dias-abiertos',
  dim: 'del',
  sick: 'enfermas',
  pregnancies: 'prenez',
  all: 'todas',
  bulls: 'toros',
  pregnant: 'prenadas',
  served: 'con-servicio',
  open: 'abiertas',
} as const;
export type BoardView = keyof typeof BOARD_VIEWS;

/**
 * The open dialog, kept in the address: Back from an animal's profile finds the board as it was
 * left, with the same list open.
 */
export function useBoardView(): [BoardView | null, (view: BoardView | null) => void] {
  const [params, setParams] = useSearchParams();
  const slug = params.get('ver');
  const view = (Object.keys(BOARD_VIEWS) as BoardView[]).find((key) => BOARD_VIEWS[key] === slug);
  const setView = (next: BoardView | null) =>
    setParams(
      (current) => {
        const changed = new URLSearchParams(current);
        if (next) changed.set('ver', BOARD_VIEWS[next]);
        else changed.delete('ver');
        return changed;
      },
      // The board stays where it was scrolled to, behind the dialog and after it.
      { replace: true, preventScrollReset: true },
    );
  return [view ?? null, setView];
}
