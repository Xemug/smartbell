import { Link, useLocation } from 'react-router-dom';

import { cx, focusRing } from '../../ui/cx';

/** The footer line under each form, e.g. "¿Ya tienes cuenta? Da click aquí". */
export function SwitchLink({
  question,
  action,
  to,
}: {
  question: string;
  action: string;
  to: string;
}) {
  // Keeps where the visitor was headed when they switch between log-in and sign-up.
  const { state } = useLocation();
  return (
    <p className="text-center text-primary type-body-md">
      {question}{' '}
      <Link to={to} state={state} className={cx('font-semibold text-primary underline', focusRing)}>
        {action}
      </Link>
    </p>
  );
}
