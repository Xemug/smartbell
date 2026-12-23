import { describe, expect, it } from 'vitest';

import { ageRange, listPath, listQuery, listStateParams, parseListState } from './listState';

const TODAY = new Date(2026, 10, 21);
const parse = (search: string) => parseListState(new URLSearchParams(search));

describe('list state in the URL', () => {
  it('round-trips a filtered, sorted, paged heifer list', () => {
    const state = parse('tipo=vaquillas&q=12&filtro=repro&valor=GESTANTE&orden=edad:desc&pagina=3');

    expect(state).toEqual({
      kind: 'vaquillas',
      q: '12',
      filter: { category: 'repro', variable: 'GESTANTE' },
      sort: { column: 'edad', direction: 'desc' },
      page: 3,
    });
    expect(parse(listStateParams(state).toString())).toEqual(state);
  });

  it('keeps defaults out of the URL', () => {
    expect(listStateParams(parse('')).toString()).toBe('');
  });

  it('drops what a list does not offer instead of failing', () => {
    // Bulls have no Grupo filter; "ABIERTA" is a cow state, not a heifer one.
    expect(parse('tipo=toros&filtro=grupo&valor=GENERAL').filter).toBeNull();
    expect(parse('tipo=vaquillas&filtro=repro&valor=ABIERTA').filter).toBeNull();
    expect(parse('tipo=caballos').kind).toBe('vacas');
    expect(parse('orden=raza:asc').sort).toBeNull();
    // Bulls have no DIM column, cows no Edad one.
    expect(parse('tipo=toros&orden=dim:asc').sort).toBeNull();
    expect(parse('orden=edad:asc').sort).toBeNull();
    expect(parse('pagina=-2').page).toBe(1);
  });

  it('sorts cows and heifers by Estado, but not bulls', () => {
    expect(parse('orden=estado:asc').sort).toEqual({ column: 'estado', direction: 'asc' });
    expect(parse('tipo=vaquillas&orden=estado:desc').sort).toEqual({
      column: 'estado',
      direction: 'desc',
    });
    // Bulls have no Estado column.
    expect(parse('tipo=toros&orden=estado:asc').sort).toBeNull();
  });

  it('accepts a custom group id', () => {
    const id = '0b7c6a4e-55a4-4e0e-9f0e-1f6c2b0f9a11';
    expect(parse(`filtro=grupo&valor=${id}`).filter).toEqual({ category: 'grupo', variable: id });
  });
});

describe('links to a list', () => {
  it('open the filter they name', () => {
    const heifers = listPath('vaquillas', 'repro', 'ABIERTAS');
    expect(heifers).toEqual({
      pathname: '/vacas',
      search: 'tipo=vaquillas&filtro=repro&valor=ABIERTAS',
    });
    expect(parse(heifers.search)).toMatchObject({
      kind: 'vaquillas',
      filter: { category: 'repro', variable: 'ABIERTAS' },
    });
    expect(listPath('vacas')).toEqual({ pathname: '/vacas', search: '' });
  });
});

describe('API query', () => {
  it('maps each category onto its parameter', () => {
    const base = { kind: 'vacas', q: '', sort: null, page: 1 } as const;
    const query = (category: string, variable: string) =>
      listQuery({ ...base, filter: { category, variable } as never }, TODAY);

    expect(query('grupo', 'GENERAL').group).toBe('GENERAL');
    expect(query('raza', 'JERSEY').breed).toBe('JERSEY');
    expect(query('repro', 'ABIERTA').repro).toBe('ABIERTA');
    expect(query('repro', 'PRENADAS')).toMatchObject({ repro_group: 'PRENADAS' });
    expect(query('repro', 'PRENADAS').repro).toBeUndefined();
    expect(query('repro', 'ABIERTAS')).toMatchObject({ repro_group: 'ABIERTAS' });
    expect(query('repro', 'ABIERTAS').repro).toBeUndefined();
    expect(query('salud', 'ENFERMA').health).toBe('ENFERMA');
    expect(query('bajas', 'MUERTE').removed_reason).toBe('MUERTE');
    expect(query('siniiga', 'SIN_SINIIGA').missing_siniiga).toBe(true);
  });

  it('sends kind, trimmed search, page and the server sort key', () => {
    const query = listQuery(
      {
        kind: 'vacas',
        q: ' 001 ',
        filter: null,
        sort: { column: 'dim', direction: 'asc' },
        page: 2,
      },
      TODAY,
    );

    expect(query).toEqual({
      kind: 'VACA',
      q: '001',
      sort: '-last_calving_date',
      page: 2,
      page_size: 10,
    });
  });

  it('asks the server to sort Estado in cycle order', () => {
    const sorted = (direction: 'asc' | 'desc') =>
      listQuery(parse(`tipo=vaquillas&orden=estado:${direction}`), TODAY).sort;
    expect(sorted('asc')).toBe('repro_state');
    expect(sorted('desc')).toBe('-repro_state');
  });

  it('filters the bulls by availability, and only the bulls', () => {
    const state = parse('tipo=toros&filtro=disponibilidad&valor=SEMEN');

    expect(state.filter).toEqual({ category: 'disponibilidad', variable: 'SEMEN' });
    expect(listQuery(state, TODAY)).toMatchObject({ kind: 'TORO', availability: 'SEMEN' });
    expect(parse('tipo=toros&filtro=disponibilidad&valor=PRESTADO').filter).toBeNull();
    expect(parse('filtro=disponibilidad&valor=SEMEN').filter).toBeNull();
  });

  it('turns a bull age bucket into a birth-date range', () => {
    expect(ageRange('0', TODAY)).toEqual({ born_from: '2025-11-22', born_to: '2026-11-21' });
    expect(ageRange('2', TODAY)).toEqual({ born_from: '2023-11-22', born_to: '2024-11-21' });
    expect(ageRange('9+', TODAY)).toEqual({ born_to: '2017-11-21' });
  });
});
