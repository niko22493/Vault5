import { describe, expect, it, vi } from 'vitest';
import { nearest, type Box } from './geometry.ts';
import { pressedActions } from './input.ts';
import { toCss } from './style.ts';

const box = (left: number, top: number, width = 100, height = 100): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

describe('nearest', () => {
  // Cuadrícula de 3×2 con la última fila incompleta.
  const grid = [box(0, 0), box(110, 0), box(220, 0), box(0, 110), box(110, 110)];
  const from = (index: number, direction: 'up' | 'down' | 'left' | 'right') =>
    nearest(grid[index] as Box, grid, direction);

  it('se mueve por filas y columnas', () => {
    expect(from(0, 'right')).toBe(1);
    expect(from(1, 'down')).toBe(4);
    expect(from(4, 'up')).toBe(1);
    expect(from(4, 'left')).toBe(3);
  });
  it('baja a la fila incompleta desde la última columna', () => expect(from(2, 'down')).toBe(4));
  it('se queda quieto en los bordes', () => {
    expect(from(0, 'left')).toBe(-1);
    expect(from(3, 'down')).toBe(-1);
  });
  it('sigue en su fila aunque la cabecera tenga algo más cerca', () => {
    const card = box(400, 60, 200, 360);
    const header = box(320, 0, 150, 40);
    expect(nearest(card, [header, box(170, 60, 200, 360)], 'left')).toBe(1);
  });
  it('salta de una lista ancha a una columna lateral', () => {
    expect(nearest(box(0, 300, 400, 80), [box(500, 0, 300, 900)], 'right')).toBe(0);
  });
});

describe('pressedActions', () => {
  const buttons = (...indexes: number[]) =>
    Array.from({ length: 17 }, (_, index) => ({ pressed: indexes.includes(index) }));

  it('traduce el DualSense', () => {
    expect([...pressedActions({ buttons: buttons(0, 5), axes: [0, 0] })]).toEqual([
      'confirm',
      'r1',
    ]);
  });
  it('ignora la deriva del stick y solo usa el eje dominante', () => {
    expect(pressedActions({ buttons: [], axes: [0.2, -0.3] }).size).toBe(0);
    expect([...pressedActions({ buttons: [], axes: [0.7, 0.9] })]).toEqual(['down']);
  });
});

describe('toCss', () => {
  it('convierte las unidades y combina listas', () => {
    expect(toCss([{ lineHeight: 40, opacity: 1 }, false, { opacity: 0.5 }])).toEqual({
      lineHeight: '40px',
      opacity: 0.5,
    });
  });
  it('traduce los degradados y la negrita', () => {
    const css = toCss({
      fontWeight: 700,
      backgroundGradient: {
        type: 'linear',
        angle: 90,
        stops: [
          { color: '#000000', offset: 0 },
          { color: '#00000000', offset: 0.5 },
        ],
      },
    });
    expect(css.fontWeight).toBe(700);
    expect(css.backgroundImage).toBe('linear-gradient(90deg, #000000 0%, #00000000 50%)');
  });
  it('avisa una vez de los estilos que la consola no admite', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const style = { boxShadow: '0 0 4px red' } as object;
    toCss(style);
    toCss(style);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});
