import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NumberField } from './NumberField';
import { TextArea } from './TextArea';
import { TextField } from './TextField';

describe('TextField', () => {
  it('ties the label and hint to the input', () => {
    render(<TextField label="Nombre" hint="Como en tu INE" />);
    const input = screen.getByRole('textbox', { name: 'Nombre' });
    expect(input).toHaveAccessibleDescription('Como en tu INE');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('shows the error instead of the hint and marks the input invalid', () => {
    render(<TextField label="Nombre" hint="Pista" error="Obligatorio" />);
    const input = screen.getByRole('textbox', { name: 'Nombre' });
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription('Obligatorio');
    expect(screen.queryByText('Pista')).toBeNull();
  });

  it('still names the input with a floating label', () => {
    render(<TextField label="Rancho" floatingLabel />);
    expect(screen.getByRole('textbox', { name: 'Rancho' })).toBeInTheDocument();
  });

  it('reveals a password on demand', async () => {
    render(<TextField label="Clave" type="password" defaultValue="vaca" />);
    const input = screen.getByLabelText('Clave');
    expect(input).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar contraseña' }));
    expect(input).toHaveAttribute('type', 'text');
  });

  it('disables the input', () => {
    render(<TextField label="Nombre" disabled />);
    expect(screen.getByRole('textbox')).toBeDisabled();
  });
});

describe('TextField marks', () => {
  it('keeps the required mark on a floating label', () => {
    render(<TextField label="Rancho" floatingLabel required />);
    expect(screen.getByText('*')).toBeInTheDocument();
  });

  it('keeps a unit visible next to an error', () => {
    render(<NumberField label="Litros" unit="L" error="Falta" value="" />);
    expect(screen.getByText('L')).toBeInTheDocument();
  });
});

describe('TextArea', () => {
  it('only resizes when scaling', () => {
    render(<TextArea label="Notas" scaling />);
    expect(screen.getByRole('textbox', { name: 'Notas' })).toHaveClass('resize-y');
  });
});

describe('NumberField', () => {
  const saved = vi.fn();
  beforeEach(() => saved.mockClear());

  function Controlled({
    initial = '',
    ...props
  }: {
    decimals?: number;
    maxLength?: number;
    initial?: string;
  }) {
    const [value, setValue] = useState(initial);
    const change = (next: string) => {
      saved(next);
      setValue(next);
    };
    return <NumberField label="Litros" {...props} value={value} onChange={change} />;
  }
  const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Litros' });
  const at = (position: number) => ({
    initialSelectionStart: position,
    initialSelectionEnd: position,
  });

  it('drops letters and asks for a numeric keyboard', async () => {
    render(<Controlled />);
    await userEvent.type(field(), '1a2b.3');
    expect(field()).toHaveValue('123');
    expect(field()).toHaveAttribute('inputmode', 'numeric');
  });

  it('allows the configured decimals', async () => {
    render(<Controlled decimals={1} />);
    await userEvent.type(field(), '12.55');
    expect(field()).toHaveValue('12.5');
    expect(field()).toHaveAttribute('inputmode', 'decimal');
  });

  it.each([
    ['1440', '1,440', '1440'],
    ['1,440', '1,440', '1440'],
    ['1,440.5', '1,440.5', '1440.5'],
    ['12.5', '12.5', '12.5'],
    ['1234567.89', '1,234,567.89', '1234567.89'],
  ])('typing %s key by key shows %s and saves %s', async (typed, shown, plain) => {
    render(<Controlled decimals={2} />);
    await userEvent.type(field(), typed);
    expect(field()).toHaveValue(shown);
    expect(saved).toHaveBeenLastCalledWith(plain);
  });

  it('reads a pasted 1,440.5', async () => {
    render(<Controlled decimals={2} />);
    await userEvent.click(field());
    await userEvent.paste('1,440.5');
    expect(field()).toHaveValue('1,440.5');
    expect(saved).toHaveBeenLastCalledWith('1440.5');
  });

  it('groups a saved value and whole-number fields', () => {
    render(<Controlled initial="1440" />);
    expect(field()).toHaveValue('1,440');
  });

  it('keeps the caret in place when an edit in the middle moves the commas', async () => {
    render(<Controlled initial="1440" />);
    await userEvent.type(field(), '23', at(1));
    expect(field()).toHaveValue('123,440');
    expect(field().selectionStart).toBe(3);
  });

  it('steps over a comma with Backspace and Delete instead of getting stuck', async () => {
    render(<Controlled initial="1440" />);
    await userEvent.type(field(), '{Backspace}{Backspace}', at(2));
    expect(field()).toHaveValue('440');
    cleanup();
    render(<Controlled initial="1440" />);
    await userEvent.type(field(), '{Delete}{Delete}', at(1));
    expect(field()).toHaveValue('140');
  });

  it('does not count the commas against maxLength', async () => {
    render(<Controlled decimals={1} maxLength={6} />);
    await userEvent.type(field(), '1234.56');
    expect(field()).toHaveValue('1,234.5');
    await userEvent.type(field(), '9', at(0));
    expect(field()).toHaveValue('1,234.5');
    expect(saved).toHaveBeenLastCalledWith('1234.5');
  });
});
