import type {
  Addon,
  GameDetail,
  GameFiles,
  GameFormat,
  IntegrityState,
  Platform,
} from '@vault5/contracts';

/** Títulos inventados: el servidor simulado no representa ningún juego real. */
const TITLES: [string, Platform, string?][] = [
  ['Marea Baja', 'ps5', 'Aventura costera. El guardado manual está en el faro.'],
  ['El último tranvía', 'ps4'],
  ['Cartógrafos del hielo', 'ps5', 'Incluye la expansión del norte.'],
  ['Ñandú Racing', 'ps4', 'Admite volante.'],
  ['Órbita 9', 'ps5'],
  ['Taller de autómatas', 'ps4', 'Versión con textos en español.'],
  ['Pan y dragones', 'ps4'],
  [
    'La biblioteca sumergida de la princesa Ágata y otros relatos',
    'ps5',
    'Título largo a propósito.',
  ],
  ['Kilómetro cero', 'ps4'],
  ['Sombras de papel', 'ps5'],
  ['Huerto lunar', 'ps5', 'Cooperativo local para cuatro personas.'],
  ['Capitana Tormenta', 'ps4'],
  ['Mecánica celeste', 'ps5'],
  ['Barrio de neón', 'ps4'],
  ['Pueblo sin mapa', 'ps5'],
  ['Relojero', 'ps4', 'Los puzles cambian según la hora de la consola.'],
  ['Trenes de vapor', 'ps4'],
  ['Zorro ártico', 'ps5'],
  ['Desván', 'ps4'],
  ['Coral', 'ps5'],
  ['Fábrica de nubes', 'ps5'],
  ['Hotel Horizonte', 'ps4'],
  ['Iguana Punch', 'ps4'],
  ['Jardín de satélites', 'ps5'],
  ['Laberinto de sal', 'ps5'],
  ['Moneda al aire', 'ps4'],
  ['Noche de verbena', 'ps4'],
  ['Pilotos de bolsillo', 'ps5'],
  ['Quince peldaños', 'ps4'],
  ['Radio Volcán', 'ps5'],
  ['Sastre de tormentas', 'ps5'],
  ['Último turno', 'ps4'],
  ['Viento de cola', 'ps5'],
  ['Yunque', 'ps4'],
];

const DESCRIPTIONS: Record<string, string> = {
  'Marea Baja':
    'Cada seis horas el mar se retira y deja al descubierto un pueblo que nadie recuerda haber inundado. Explora sus calles antes de que vuelva el agua, repara el viejo faro y decide qué merece la pena salvar.',
  'Cartógrafos del hielo':
    'Dibuja el mapa de un continente que se mueve. Dirige una expedición a través de la ventisca, elige qué rutas arriesgar y vuelve a casa con algo más que historias.',
  'Órbita 9':
    'Una estación abandonada, nueve módulos y una voz que insiste en que todo va bien. Un juego de terror lento, sin armas y con muy poco oxígeno.',
  'La biblioteca sumergida de la princesa Ágata y otros relatos':
    'Seis cuentos enlazados sobre un palacio que se hunde un piso cada noche. Resuelve los enigmas de cada sala, escucha a quienes se quedaron y recompón el último libro. '.repeat(
      3,
    ),
  'Sombras de papel':
    'Recorta tu silueta y dóblala para pasar por donde nadie más cabe. Plataformas y sigilo en un teatro que se construye mientras avanzas.',
};
const GENERIC = [
  'Un mundo pequeño con reglas propias. Aprende cómo funciona, mejora tu equipo y descubre qué ocurrió antes de que llegaras.',
  'Partidas cortas y decisiones difíciles. Cada intento cambia el camino y ninguna victoria se parece a la anterior.',
  'Conduce, construye y negocia a tu ritmo. Hay una historia que seguir, pero nadie te mete prisa.',
];
const GENRES = [
  ['Aventura', 'Indie'],
  ['Estrategia', 'Simulación'],
  ['Aventura', 'Supervivencia'],
  ['Carreras', 'Deportes'],
  ['Terror', 'Aventura'],
  ['Simulación'],
  ['Rol', 'Fantasía'],
  ['Puzles', 'Aventura'],
  ['Carreras'],
  ['Plataformas', 'Acción'],
];
const STUDIOS = ['Estudio Alféizar', 'Tres Mareas', 'Nube Baja', 'Taller Norte'];
/** Los de índice múltiplo de 6 (menos el primero) quedan sin ficha, como un juego sin documentar. */
export const hasInfo = (index: number) => index === 0 || index % 6 !== 0;
export const SCREENSHOTS = 5;

/** Uno de cada tres tiene actualizaciones y DLC; el primero, dos de cada. */
function addonsOf(id: string, index: number): Addon[] {
  if (index % 3 !== 0) return [];
  const addon = (
    kind: Addon['kind'],
    number: number,
    title: string,
    version: string | null,
  ): Addon => ({
    id: `${id}-${kind}-${number}`,
    kind,
    title,
    version,
    sizeBytes: 9_000_000 + ((index * 3_111_113 + number * 5_000_011) % 20_000_000),
    // El segundo DLC está dañado, para ver también ese caso.
    sha256: null,
    integrity: kind === 'dlc' && number === 2 ? 'mismatch' : 'verified',
    minFirmware: null,
    downloadPath: `/api/v1/addons/${id}-${kind}-${number}/download`,
    livePath: `/api/v1/live/0/mock/${id}-${kind}-${number}.pkg`,
  });
  return [
    addon('update', 2, 'Actualización', '02.10'),
    ...(index === 0 ? [addon('update', 1, 'Actualización', '02.00')] : []),
    addon('dlc', 1, 'La otra orilla', null),
    ...(index === 0 ? [addon('dlc', 2, 'Banda sonora', null)] : []),
  ];
}

/** Los que no son un paquete, para ver también ese caso. */
const FORMATS: Partial<Record<number, GameFormat>> = { 2: 'folder', 4: 'image' };

/** Ficheros de un juego que no es un paquete. Los tamaños suman el del juego. */
export function filesOf(game: MockGame): GameFiles {
  const size = game.sizeBytes ?? 0;
  if (game.format !== 'folder') {
    const name = `${game.titleId}.ffpkg`;
    return { name, total: 1, files: [{ path: name, sizeBytes: size }] };
  }
  const small = ['sce_sys/param.json', 'sce_sys/icon0.png', 'data/textos.dat'].map((path) => ({
    path,
    sizeBytes: 40_000,
  }));
  const files = [
    ...small,
    { path: 'data/vacio.dat', sizeBytes: 0 },
    { path: 'data/mundo.dat', sizeBytes: size - 10_000_000 - small.length * 40_000 },
    { path: 'eboot.bin', sizeBytes: 10_000_000 },
  ];
  return { name: `${game.titleId}-app`, total: files.length, files };
}

export type MockGame = Omit<
  GameDetail,
  | 'coverPath'
  | 'coverRatio'
  | 'backdropPath'
  | 'screenshots'
  | 'trailerPath'
  | 'downloadPath'
  | 'livePath'
  | 'newestVersion'
  | 'sha256'
>;

export const GAMES: MockGame[] = TITLES.map(([title, platform, notes = ''], index) => {
  const number = String(10_001 + index * 37);
  const titleId = `${platform === 'ps5' ? 'PPSA' : 'CUSA'}${number}`;
  const states: IntegrityState[] = ['verified', 'verified', 'unverified', 'verified', 'mismatch'];
  return {
    id: `mock-${index + 1}`,
    title,
    titleId,
    contentId: `EP0001-${titleId}_00-MOCK00000000${String(index).padStart(4, '0')}`,
    version: `01.${String((index * 7) % 30).padStart(2, '0')}`,
    platform,
    format: FORMATS[index] ?? 'pkg',
    // Pequeños para que la descarga completa quepa en unos segundos.
    sizeBytes: 24_000_000 + ((index * 7_919_337) % 90_000_000),
    integrity: states[index % states.length] as IntegrityState,
    // Alguno pide un sistema más nuevo que el de la consola simulada.
    minFirmware: platform === 'ps5' ? (index % 6 === 5 ? '15.20' : '10.40') : null,
    addedAt: `2026-${String(1 + (index % 12)).padStart(2, '0')}-${String(1 + ((index * 5) % 28)).padStart(2, '0')}T10:00:00.000Z`,
    notes,
    description: hasInfo(index)
      ? (DESCRIPTIONS[title] ?? (GENERIC[index % GENERIC.length] as string))
      : '',
    genres: hasInfo(index) ? (GENRES[index % GENRES.length] as string[]) : [],
    developer: hasInfo(index) ? (STUDIOS[index % STUDIOS.length] as string) : null,
    year: hasInfo(index) ? 2014 + ((index * 5) % 13) : null,
    score: hasInfo(index) && index % 4 !== 3 ? 61 + ((index * 13) % 36) : null,
    fileName: `${titleId}.pkg`,
    addons: addonsOf(`mock-${index + 1}`, index),
  };
});
