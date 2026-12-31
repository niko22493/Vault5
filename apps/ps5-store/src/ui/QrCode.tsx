import { View } from '@ps5-react/core';
import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

/** Margen blanco alrededor, en módulos: sin él muchos móviles no lo leen. */
const QUIET = 4;

/** Con cajas y no con SVG: el motor limita los puntos de cada dibujo. */
export function QrCode({ text, maxSize }: { text: string; maxSize: number }) {
  const { count, runs } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(text);
    code.make();
    const size = code.getModuleCount();
    const found: { row: number; column: number; length: number }[] = [];
    for (let row = 0; row < size; row += 1) {
      for (let column = 0; column < size; column += 1) {
        if (!code.isDark(row, column)) continue;
        const start = column;
        while (column < size && code.isDark(row, column)) column += 1;
        found.push({ row, column: start, length: column - start });
      }
    }
    return { count: size, runs: found };
  }, [text]);
  // En píxeles enteros, para que los bordes queden nítidos.
  const module = Math.floor(maxSize / (count + QUIET * 2));
  const size = module * (count + QUIET * 2);
  return (
    <View style={{ width: size, height: size, borderRadius: 12, backgroundColor: '#ffffff' }}>
      {runs.map(({ row, column, length }) => (
        <View
          key={`${row}:${column}`}
          style={{
            position: 'absolute',
            left: (column + QUIET) * module,
            top: (row + QUIET) * module,
            width: length * module,
            height: module,
            backgroundColor: '#000000',
          }}
        />
      ))}
    </View>
  );
}
