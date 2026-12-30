/** PNG de 1×1. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function fakeSfo(values: Record<string, string>): Buffer {
  const entries = Object.entries(values);
  const keys = Buffer.from(entries.map(([key]) => `${key}\0`).join(''), 'latin1');
  const data = entries.map(([, value]) => Buffer.from(`${value}\0`, 'utf8'));
  const keyTable = 0x14 + entries.length * 16;
  const dataTable = keyTable + keys.length;
  const head = Buffer.alloc(keyTable);
  head.writeUInt32BE(0x00505346, 0);
  head.writeUInt32LE(keyTable, 0x08);
  head.writeUInt32LE(dataTable, 0x0c);
  head.writeUInt32LE(entries.length, 0x10);
  let keyOffset = 0;
  let dataOffset = 0;
  entries.forEach(([key], index) => {
    const at = 0x14 + index * 16;
    const length = data[index]?.length ?? 0;
    head.writeUInt16LE(keyOffset, at);
    head.writeUInt16LE(0x0204, at + 2);
    head.writeUInt32LE(length, at + 4);
    head.writeUInt32LE(length, at + 8);
    head.writeUInt32LE(dataOffset, at + 12);
    keyOffset += key.length + 1;
    dataOffset += length;
  });
  return Buffer.concat([head, keys, ...data]);
}

/** Contenedor con la estructura de un paquete de PS4, sin contenido de ningún juego. */
export function fakePackage(
  sfoValues: Record<string, string>,
  padding = 0,
  withBackdrop = false,
): Buffer {
  const sfo = fakeSfo(sfoValues);
  const table = 0x200;
  const head = Buffer.alloc(0x400);
  const images = [0x1200, ...(withBackdrop ? [0x1006] : [])];
  head.writeUInt32BE(0x7f434e54, 0);
  head.writeUInt32BE(1 + images.length, 0x10);
  head.writeUInt32BE(table, 0x18);
  head.write('EP0001-CUSA00001_00-VAULT5TESTGAME01', 0x40, 'latin1');
  const entries: [number, number, number][] = [
    [0x1000, head.length, sfo.length],
    ...images.map((id, index): [number, number, number] => [
      id,
      head.length + sfo.length + index * PNG.length,
      PNG.length,
    ]),
  ];
  entries.forEach(([id, offset, length], index) => {
    const at = table + index * 32;
    head.writeUInt32BE(id, at);
    head.writeUInt32BE(offset, at + 16);
    head.writeUInt32BE(length, at + 20);
  });
  return Buffer.concat([head, sfo, ...images.map(() => PNG), Buffer.alloc(padding, 7)]);
}
