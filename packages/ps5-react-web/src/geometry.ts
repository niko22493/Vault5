export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Salirse de la fila o columna cuesta el doble que ir más lejos. */
const SIDE_WEIGHT = 2;

/**
 * Elige el elemento más cercano en una dirección, midiendo entre bordes como ps5-react. Si empatan, el
 * más alineado. Devuelve su índice o -1.
 */
export function nearest(from: Box, candidates: Box[], direction: Direction): number {
  const horizontal = direction === 'left' || direction === 'right';
  /** Borde de entrada y de salida, en el sentido de la marcha. */
  const along = (box: Box): [number, number] => {
    const [low, high] = horizontal ? [box.left, box.right] : [box.top, box.bottom];
    return direction === 'right' || direction === 'down' ? [low, high] : [-high, -low];
  };
  const [fromNear, fromFar] = along(from);
  const [start, end] = horizontal ? (['top', 'bottom'] as const) : (['left', 'right'] as const);

  let best = -1;
  let bestScore = Infinity;
  let bestShared = -Infinity;
  candidates.forEach((box, index) => {
    const [near, far] = along(box);
    if (near <= fromNear || far <= fromFar) return;
    /** Lo que comparten a lo ancho; si es negativo, lo que las separa. */
    const shared = Math.min(box[end], from[end]) - Math.max(box[start], from[start]);
    const score = Math.max(0, near - fromFar) + Math.max(0, -shared) * SIDE_WEIGHT;
    if (score < bestScore || (score === bestScore && shared > bestShared)) {
      best = index;
      bestScore = score;
      bestShared = shared;
    }
  });
  return best;
}
