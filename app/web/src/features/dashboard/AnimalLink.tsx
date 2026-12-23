import { Link } from 'react-router-dom';

import { cx, focusRing } from '../../ui/cx';
import { ANIMALS_PATH } from '../animals/list/listState';

/** Her ID in a board's list, which opens her profile. */
export function AnimalLink({ animal }: { animal: { id: string; control_id: string } }) {
  return (
    <Link
      to={`${ANIMALS_PATH}/${animal.id}`}
      className={cx('rounded-sm text-primary-text underline underline-offset-2', focusRing)}
    >
      {animal.control_id}
    </Link>
  );
}
