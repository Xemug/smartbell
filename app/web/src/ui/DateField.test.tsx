import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DateField } from './DateField';
import { DateRangeField, type IsoRange } from './DateRangeField';
import { maskDate, parseDisplay, toDisplay } from './dates';

// Fake only Date: a stubbed timer queue would stall Radix and user-event.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 15, 12) });
});
afterEach(() => {
  vi.useRealTimers();
});

function Controlled({
  initial = '',
  onChange,
  maxDate,
}: {
  initial?: string;
  onChange?: (v: string) => void;
  maxDate?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <DateField
      label="Fecha"
      value={value}
      maxDate={maxDate}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

const input = () => screen.getByRole('textbox', { name: 'Fecha' });

describe('date helpers', () => {
  it('masks digits into DD/MM/YYYY', () => {
    expect(maskDate('31102026')).toBe('31/10/2026');
    expect(maskDate('3a1')).toBe('31');
    expect(maskDate('311')).toBe('31/1');
  });

  it('parses only real dates', () => {
    expect(parseDisplay('31/10/2026')).toBe('2026-10-31');
    expect(parseDisplay('31/02/2026')).toBeNull();
    expect(parseDisplay('1/2/2026')).toBeNull();
  });

  it('does not shift days across time zones', () => {
    expect(toDisplay('2026-01-01')).toBe('01/01/2026');
  });
});

describe('DateField', () => {
  it('starts on today when left uncontrolled', () => {
    render(<DateField label="Fecha" />);
    expect(input()).toHaveValue('15/10/2026');
  });

  it('reports today when bound with no value, and leaves it out when limits exclude it', () => {
    const onChange = vi.fn();
    render(<DateField label="Fecha" onChange={onChange} />);
    expect(onChange).toHaveBeenCalledWith('2026-10-15');
    const past = vi.fn();
    render(<DateField label="Otra" maxDate="2026-01-01" onChange={past} />);
    expect(past).not.toHaveBeenCalled();
  });

  it('drops typed text when the parent loads another date', async () => {
    function Reloading() {
      const [value, setValue] = useState('2026-10-01');
      return (
        <>
          <DateField label="Fecha" maxDate="today" value={value} onChange={setValue} />
          <button onClick={() => setValue('2026-01-05')}>Cargar</button>
        </>
      );
    }
    render(<Reloading />);
    fireEvent.change(input(), { target: { value: '16102099' } });
    expect(input()).toBeInvalid();
    await userEvent.click(screen.getByRole('button', { name: 'Cargar' }));
    expect(input()).toHaveValue('05/01/2026');
    expect(input()).toBeValid();
  });

  it('accepts a typed past date', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} maxDate="today" />);
    await userEvent.type(input(), '01102026');
    expect(onChange).toHaveBeenLastCalledWith('2026-10-01');
    expect(input()).toHaveValue('01/10/2026');
    expect(input()).toBeValid();
  });

  it('rejects a typed future date with maxDate=today and clears the value', async () => {
    const onChange = vi.fn();
    render(<Controlled initial="2026-10-01" onChange={onChange} maxDate="today" />);
    await userEvent.clear(input());
    await userEvent.type(input(), '16102026');
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(input()).toBeInvalid();
    expect(input()).toHaveAccessibleDescription('La fecha no puede ser futura');
    expect(input()).toHaveValue('16/10/2026');
  });

  it('allows today itself', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} maxDate="today" />);
    await userEvent.type(input(), '15102026');
    expect(onChange).toHaveBeenLastCalledWith('2026-10-15');
  });

  it('allows future dates without maxDate', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await userEvent.type(input(), '16102026');
    expect(onChange).toHaveBeenLastCalledWith('2026-10-16');
  });

  it('flags an impossible date, and a partial one on blur', async () => {
    render(<Controlled />);
    await userEvent.type(input(), '31022026');
    expect(input()).toHaveAccessibleDescription('Escribe una fecha válida (DD/MM/AAAA)');
    await userEvent.clear(input());
    await userEvent.type(input(), '12');
    expect(input()).toBeValid();
    await userEvent.tab();
    expect(input()).toBeInvalid();
  });

  it('disables future days in the calendar and picks a past one', async () => {
    const onChange = vi.fn();
    render(<Controlled initial="2026-10-10" onChange={onChange} maxDate="today" />);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir calendario' }));
    const grid = await screen.findByRole('grid');
    expect(within(grid).getByRole('button', { name: /16 de octubre/ })).toBeDisabled();
    await userEvent.click(within(grid).getByRole('button', { name: /14 de octubre/ }));
    expect(onChange).toHaveBeenCalledWith('2026-10-14');
    expect(screen.queryByRole('grid')).toBeNull();
  });

  it('clears a rejection once a valid date is picked', async () => {
    render(<Controlled maxDate="today" />);
    fireEvent.change(input(), { target: { value: '16102026' } });
    expect(input()).toBeInvalid();
    await userEvent.click(screen.getByRole('button', { name: 'Abrir calendario' }));
    await userEvent.click(await screen.findByRole('button', { name: /14 de octubre/ }));
    expect(input()).toBeValid();
    expect(input()).toHaveValue('14/10/2026');
  });
});

describe('Calendar header and size', () => {
  const open = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Abrir calendario' }));
    return screen.findByRole('grid');
  };
  const weekRows = (grid: HTMLElement) => within(grid).getAllByRole('gridcell').length / 7;
  const header = () => screen.getByRole('button', { name: /Elegir el año/ });
  const yearList = () =>
    within(screen.getByRole('group', { name: 'Elegir el año' }))
      .getAllByRole('button')
      .map((b) => b.textContent);

  it('draws six week rows whatever the month', async () => {
    // February 2027 starts on a Monday and fills four weeks; January 2027 needs five.
    render(<Controlled initial="2027-02-10" />);
    expect(weekRows(await open())).toBe(6);
    await userEvent.click(screen.getByRole('button', { name: 'Mes anterior' }));
    expect(header()).toHaveTextContent(/enero 2027/i);
    expect(weekRows(screen.getByRole('grid'))).toBe(6);
  });

  it('opens a year grid from the header, with no month or year dropdowns', async () => {
    const onChange = vi.fn();
    render(<Controlled initial="2026-10-10" onChange={onChange} maxDate="today" />);
    await open();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(header()).toHaveTextContent(/octubre 2026/i);
    await userEvent.click(header());
    expect(header()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('grid')).toBeNull();
    // Oldest first, thirty years back with no lower limit, nothing past the upper one.
    const years = yearList();
    expect(years[0]).toBe('1996');
    expect(years.at(-1)).toBe('2026');
    expect(screen.getByRole('button', { name: '2026', pressed: true })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: '2019' }));
    // Back on the days, same month, the picked year.
    const grid = screen.getByRole('grid');
    expect(header()).toHaveTextContent(/octubre 2019/i);
    await userEvent.click(screen.getByRole('button', { name: 'Mes anterior' }));
    await userEvent.click(
      within(screen.getByRole('grid')).getByRole('button', { name: /14 de septiembre de 2019/ }),
    );
    expect(grid).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith('2019-09-14');
  });

  it('stops the arrows at the limits and keeps a picked year inside them', async () => {
    render(<Controlled initial="2026-10-10" maxDate="today" />);
    await open();
    expect(screen.getByRole('button', { name: 'Mes siguiente' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Mes siguiente' }));
    expect(header()).toHaveTextContent(/octubre 2026/i);
  });

  it('starts the year list at the lower limit when one is set', async () => {
    render(<DateField label="Fecha" value="2025-06-01" minDate="2024-03-05" maxDate="today" />);
    await open();
    await userEvent.click(header());
    expect(yearList()).toEqual(['2024', '2025', '2026']);
  });

  it('reaches a typed date older than the default year range', async () => {
    render(<Controlled initial="1990-06-15" maxDate="today" />);
    await open();
    expect(header()).toHaveTextContent(/junio 1990/i);
    await userEvent.click(header());
    expect(yearList()[0]).toBe('1990');
  });

  it('never inverts the range when only an old upper limit is set', async () => {
    render(<DateField label="Fecha" value="1979-05-01" maxDate="1980-01-01" />);
    await open();
    await userEvent.click(header());
    expect(yearList()).toContain('1979');
    expect(yearList().at(-1)).toBe('1980');
  });

  it('shows one-letter weekday initials, Monday first', async () => {
    render(<Controlled initial="2026-10-10" />);
    const grid = await open();
    // The weekday row is hidden from screen readers (they hear full names), so read the cells.
    const heads = Array.from(grid.querySelectorAll('thead th'), (h) => h.textContent);
    expect(heads).toEqual(['L', 'M', 'M', 'J', 'V', 'S', 'D']);
  });
});

describe('DateRangeField', () => {
  function Range({
    onChange,
    initial = null,
  }: {
    onChange?: (v: IsoRange | null) => void;
    initial?: IsoRange | null;
  }) {
    const [value, setValue] = useState<IsoRange | null>(initial);
    return (
      <DateRangeField
        label="Periodo"
        maxDate="today"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      />
    );
  }
  const trigger = () => screen.getByRole('button', { name: /Periodo/ });
  const day = (n: number) =>
    screen.findByRole('button', { name: new RegExp(`\\b${n} de octubre`) });

  it('applies once both ends are picked', async () => {
    const onChange = vi.fn();
    render(<Range onChange={onChange} />);
    await userEvent.click(trigger());
    await userEvent.click(await day(3));
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(await day(9));
    expect(onChange).toHaveBeenCalledWith({ from: '2026-10-03', to: '2026-10-09' });
    expect(trigger()).toHaveTextContent('03/10/2026 – 09/10/2026');
    expect(screen.queryByRole('grid')).toBeNull();
  });

  it('orders ends picked backwards', async () => {
    const onChange = vi.fn();
    render(<Range onChange={onChange} />);
    await userEvent.click(trigger());
    await userEvent.click(await day(9));
    await userEvent.click(await day(3));
    expect(onChange).toHaveBeenCalledWith({ from: '2026-10-03', to: '2026-10-09' });
  });

  it('starts over when an existing range is reopened', async () => {
    const onChange = vi.fn();
    render(<Range initial={{ from: '2026-10-03', to: '2026-10-09' }} onChange={onChange} />);
    await userEvent.click(trigger());
    await userEvent.click(await day(5));
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(await day(7));
    expect(onChange).toHaveBeenCalledWith({ from: '2026-10-05', to: '2026-10-07' });
  });

  it('keeps future days out of reach', async () => {
    render(<Range />);
    await userEvent.click(trigger());
    expect(await day(16)).toBeDisabled();
  });

  it('clears with Borrar and leaves the range with Cancelar', async () => {
    const onChange = vi.fn();
    render(<Range initial={{ from: '2026-10-03', to: '2026-10-09' }} onChange={onChange} />);
    await userEvent.click(trigger());
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => {
      await userEvent.click(trigger());
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Borrar' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });
});
