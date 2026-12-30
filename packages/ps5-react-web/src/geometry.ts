export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Penaliza más desviarse de la fila o columna que ir un poco más lejos. */
const SIDE_WEIGHT = 3;
const EPSILON = 1;

/** Elige el elemento más cercano en una dirección. Devuelve su índice o -1. */
export function nearest(from: Box, candidates: Box[], direction: Direction): number {
  const horizontal = direction === 'left' || direction === 'right';
  const sign = direction === 'right' || direction === 'down' ? 1 : -1;
  const center = (box: Box) => (horizontal ? box.left + box.right : box.top + box.bottom) / 2;
  const [start, end] = horizontal ? (['top', 'bottom'] as const) : (['left', 'right'] as const);

  let best = -1;
  let bestScore = Infinity;
  candidates.forEach((box, index) => {
    const ahead = (center(box) - center(from)) * sign;
    if (ahead <= EPSILON) return;
    const gap = Math.max(0, box[start] - from[end], from[start] - box[end]);
    const offCenter = Math.abs((box[start] + box[end] - from[start] - from[end]) / 2);
    const score = ahead + gap * SIDE_WEIGHT + offCenter * 0.1;
    if (score < bestScore) {
      best = index;
      bestScore = score;
    }
  });
  return best;
}
