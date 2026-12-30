import type { GameDetail, IntegrityState, Platform } from '@vault5/contracts';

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

export type MockGame = Omit<GameDetail, 'coverPath' | 'downloadPath' | 'sha256'>;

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
    // Pequeños para que la descarga completa quepa en unos segundos.
    sizeBytes: 24_000_000 + ((index * 7_919_337) % 90_000_000),
    integrity: states[index % states.length] as IntegrityState,
    addedAt: `2026-${String(1 + (index % 12)).padStart(2, '0')}-${String(1 + ((index * 5) % 28)).padStart(2, '0')}T10:00:00.000Z`,
    notes,
    fileName: `${titleId}.pkg`,
  };
});

const PALETTES = [
  ['#1f4e5f', '#f2a65a', '#f4e8c1'],
  ['#5b2a4a', '#e8505b', '#f9d56e'],
  ['#223843', '#77b6a8', '#eff1f3'],
  ['#3d405b', '#e07a5f', '#f4f1de'],
  ['#2d4a22', '#a7c957', '#f2e8cf'],
  ['#432371', '#faae7b', '#fff1e6'],
  ['#0b3954', '#ff6663', '#bfd7ea'],
] as const;

/** Carátulas geométricas generadas, distintas para cada juego. */
export function coverSvg(index: number): string {
  const [back, shape, light] = PALETTES[index % PALETTES.length] as (typeof PALETTES)[number];
  const n = index + 1;
  const bars = Array.from({ length: 4 + (n % 4) }, (_, i) => {
    const y = 300 + i * 34;
    return `<path d="M0 ${y} Q128 ${y - 60 + ((n * 23 + i * 31) % 90)} 256 ${y} T512 ${y}" stroke="${light}" stroke-width="${3 + (i % 3) * 4}" fill="none" opacity="${0.9 - i * 0.1}"/>`;
  }).join('');
  const x = 120 + ((n * 67) % 270);
  const figure =
    n % 3 === 0
      ? `<rect x="${x - 80}" y="80" width="160" height="160" fill="${shape}" transform="rotate(${(n * 17) % 60} ${x} 160)"/>`
      : n % 3 === 1
        ? `<circle cx="${x}" cy="170" r="${70 + (n % 5) * 12}" fill="${shape}"/>`
        : `<path d="M${x} 50 L${x + 120} 270 L${x - 120} 270 Z" fill="${shape}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${back}"/>${figure}${bars}</svg>`;
}
