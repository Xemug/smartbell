import { Link } from 'react-router-dom';

import { useBackHere } from '../../app/backTo';
import { cx, focusRing } from '../../ui/cx';
import { ANIMALS_PATH } from '../animals/list/listState';

/** Her ID in a board's list, which opens her profile; Back returns to that list. */
export function AnimalLink({ animal }: { animal: { id: string; control_id: string } }) {
  const backHere = useBackHere();
  return (
    <Link
      to={`${ANIMALS_PATH}/${animal.id}`}
      state={backHere}
      className={cx('rounded-sm text-primary-text underline underline-offset-2', focusRing)}
    >
      {animal.control_id}
    </Link>
  );
}
