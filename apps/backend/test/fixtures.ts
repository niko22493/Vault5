/** PNG de 1×1. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export function fakeSfo(values: Record<string, string | number>): Buffer {
  const entries = Object.entries(values);
  const keys = Buffer.from(entries.map(([key]) => `${key}\0`).join(''), 'latin1');
  const data = entries.map(([, value]) => {
    if (typeof value === 'string') return Buffer.from(`${value}\0`, 'utf8');
    const integer = Buffer.alloc(4);
    integer.writeUInt32LE(value);
    return integer;
  });
  const keyTable = 0x14 + entries.length * 16;
  const dataTable = keyTable + keys.length;
  const head = Buffer.alloc(keyTable);
  head.writeUInt32BE(0x00505346, 0);
  head.writeUInt32LE(keyTable, 0x08);
  head.writeUInt32LE(dataTable, 0x0c);
  head.writeUInt32LE(entries.length, 0x10);
  let keyOffset = 0;
  let dataOffset = 0;
  entries.forEach(([key, value], index) => {
    const at = 0x14 + index * 16;
    const length = data[index]?.length ?? 0;
    head.writeUInt16LE(keyOffset, at);
    head.writeUInt16LE(typeof value === 'string' ? 0x0204 : 0x0404, at + 2);
    head.writeUInt32LE(length, at + 4);
    head.writeUInt32LE(length, at + 8);
    head.writeUInt32LE(dataOffset, at + 12);
    keyOffset += key.length + 1;
    dataOffset += length;
  });
  return Buffer.concat([head, keys, ...data]);
}

type Entry = [id: number, data: Buffer];

function container(contentId: string, entries: Entry[], type = 0, flags = 0): Buffer {
  const table = 0x200;
  const head = Buffer.alloc(0x400);
  head.writeUInt32BE(0x7f434e54, 0);
  head.writeUInt32BE(entries.length, 0x10);
  head.writeUInt32BE(table, 0x18);
  head.write(contentId, 0x40, 'latin1');
  head.writeUInt32BE(type, 0x74);
  head.writeUInt32BE(flags, 0x78);
  let offset = head.length;
  entries.forEach(([id, data], index) => {
    const at = table + index * 32;
    head.writeUInt32BE(id, at);
    head.writeUInt32BE(offset, at + 16);
    head.writeUInt32BE(data.length, at + 20);
    offset += data.length;
  });
  return Buffer.concat([head, ...entries.map(([, data]) => data)]);
}

/** Paquete de PS5: una cabecera que dice dónde empieza el contenedor. */
export function fakePs5Package(param: object, { type = 0x20, flags = 0x0a020000 } = {}): Buffer {
  const head = Buffer.alloc(0x1000);
  head.writeUInt32BE(0x7f464948, 0);
  head.writeBigUInt64LE(BigInt(head.length), 0x58);
  const entries: Entry[] = [
    [0x2000, Buffer.from(JSON.stringify(param))],
    [0x1200, PNG],
  ];
  return Buffer.concat([
    head,
    container('EP0001-PPSA00001_00-VAULT5TESTGAME01', entries, type, flags),
  ]);
}

/** Contenedor con la estructura de un paquete de PS4, sin contenido de ningún juego. */
export function fakePackage(
  sfoValues: Record<string, string | number>,
  padding = 0,
  withBackdrop = false,
): Buffer {
  const images = [0x1200, ...(withBackdrop ? [0x1006] : [])];
  const entries: Entry[] = [[0x1000, fakeSfo(sfoValues)], ...images.map((id): Entry => [id, PNG])];
  const data = container('EP0001-CUSA00001_00-VAULT5TESTGAME01', entries);
  return Buffer.concat([data, Buffer.alloc(padding, 7)]);
}
