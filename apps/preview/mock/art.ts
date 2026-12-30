/**
 * Paisajes generados, distintos para cada juego y cada plano. Ocupan el lugar de las carátulas y
 * capturas para poder juzgar el diseño sin usar material de ningún juego.
 */
interface Palette {
  sky: [string, string, string];
  light: string;
  land: [string, string, string];
}

const PALETTES: Palette[] = [
  {
    sky: ['#0b1f33', '#27506b', '#e8a87c'],
    light: '#ffe9c9',
    land: ['#31566b', '#1b3546', '#0a161f'],
  },
  {
    sky: ['#1a0f2b', '#5a2a5e', '#e06a5b'],
    light: '#ffd6a8',
    land: ['#5b2f58', '#331a3a', '#140a1a'],
  },
  {
    sky: ['#0f2a2c', '#3d7a74', '#d9e6c8'],
    light: '#fbffe8',
    land: ['#3c6f68', '#1f4443', '#0b1c1d'],
  },
  {
    sky: ['#101318', '#3a4656', '#a9b8c6'],
    light: '#f4f8ff',
    land: ['#4b5a6b', '#28323e', '#0e1217'],
  },
  {
    sky: ['#2a0d0d', '#8a2f1f', '#f0a044'],
    light: '#ffe2a0',
    land: ['#7a3322', '#441a15', '#180908'],
  },
  {
    sky: ['#07101f', '#143a6b', '#5fb0d9'],
    light: '#e2f6ff',
    land: ['#1f4d78', '#112c49', '#060f1b'],
  },
  {
    sky: ['#17200d', '#55692a', '#e3cf7a'],
    light: '#fff6c8',
    land: ['#566a2f', '#2f3d1b', '#10160a'],
  },
];

/** Aleatorio con semilla: la misma imagen en cada recarga. */
function random(seed: number): () => number {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function ridge(next: () => number, width: number, height: number, base: number, rough: number) {
  const steps = 14;
  const points = Array.from({ length: steps + 1 }, (_, step) => {
    const y = base - (next() - 0.3) * rough;
    return `${Math.round((step / steps) * width)} ${Math.round(y)}`;
  });
  return `M0 ${height} L${points.join(' L')} L${width} ${height} Z`;
}

function skyline(next: () => number, width: number, height: number, base: number) {
  let path = `M0 ${height}`;
  for (let x = 0; x < width;) {
    const step = width * (0.02 + next() * 0.05);
    const top = Math.round(base - next() * height * 0.3);
    path += ` L${Math.round(x)} ${top} L${Math.round(x + step)} ${top}`;
    x += step;
  }
  return `${path} L${width} ${height} Z`;
}

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Título de la carátula, repartido en líneas de unas doce letras. */
function lettering(title: string, width: number, height: number): string {
  const lines = title.split(' ').reduce<string[]>((all, word) => {
    const last = all.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= 12)
      all[all.length - 1] = `${last} ${word}`;
    else all.push(word);
    return all;
  }, []);
  const size = Math.min(76, (width * 1.5) / Math.max(...lines.map((line) => line.length)));
  const start = height * 0.9 - (lines.length - 1) * size * 1.08;
  return lines
    .map(
      (line, index) =>
        `<text x="${width / 2}" y="${start + index * size * 1.08}" text-anchor="middle" font-family="Georgia, serif" font-size="${size}" fill="#fff">${escapeXml(line)}</text>`,
    )
    .join('');
}

export function sceneSvg(index: number, shot: number, width: number, height: number, title = '') {
  const next = random(index * 101 + shot * 17 + 1);
  const { sky, light, land } = PALETTES[
    (index * 3 + (shot > 1 ? shot : 0)) % PALETTES.length
  ] as Palette;
  const sun = { x: width * (0.45 + next() * 0.4), y: height * (0.2 + next() * 0.25) };
  const size = height * (0.05 + next() * 0.1);
  const stars = Array.from({ length: 50 }, () => {
    const opacity = (next() * 0.7).toFixed(2);
    return `<circle cx="${Math.round(next() * width)}" cy="${Math.round(next() * height * 0.5)}" r="${(0.6 + next() * 1.6).toFixed(1)}" fill="${light}" opacity="${opacity}"/>`;
  }).join('');
  const layers = land
    .map((tone, depth) => {
      const base = height * (0.58 + depth * 0.14);
      const path =
        (index + shot) % 3 === 1 && depth === 1
          ? skyline(next, width, height, base)
          : ridge(next, width, height, base, height * (0.3 - depth * 0.07));
      return `<path d="${path}" fill="${tone}"/><rect y="${base}" width="${width}" height="${height * 0.14}" fill="url(#fog)"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset=".45" stop-color="${sky[1]}"/><stop offset=".72" stop-color="${sky[2]}"/></linearGradient><linearGradient id="fog" x2="0" y2="1"><stop stop-color="${sky[2]}" stop-opacity="0"/><stop offset="1" stop-color="${sky[2]}" stop-opacity=".16"/></linearGradient><radialGradient id="glow"><stop stop-color="${light}" stop-opacity=".55"/><stop offset="1" stop-color="${light}" stop-opacity="0"/></radialGradient><linearGradient id="foot" x2="0" y2="1"><stop offset=".45" stop-opacity="0"/><stop offset="1" stop-opacity=".75"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#sky)"/>${stars}<circle cx="${sun.x}" cy="${sun.y}" r="${size * 4}" fill="url(#glow)"/><circle cx="${sun.x}" cy="${sun.y}" r="${size}" fill="${light}"/>${layers}${title === '' ? '' : `<rect width="${width}" height="${height}" fill="url(#foot)"/>${lettering(title, width, height)}`}</svg>`;
}
