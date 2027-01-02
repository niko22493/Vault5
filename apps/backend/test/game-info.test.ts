import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SecretBox } from '../src/crypto.ts';
import { buildDiscover } from '../src/discover.ts';
import {
  PlayStationInfoProvider,
  ratingAge,
  plainText,
  storeDescription,
  titleKey,
} from '../src/game-info.ts';
import { MIGRATIONS, Store } from '../src/store.ts';
import { PNG } from './fixtures.ts';

const signal = new AbortController().signal;
const box = new SecretBox('clave-de-prueba-0123456789abcdefghij');

const productId = (titleId: string) => `EP0001-${titleId}_00-GRANJUEGO0000000`;
const image = (path: string) => `https://vulcan.dl.playstation.net/ap/${path}`;

interface FakeProduct {
  name: string;
  region?: string;
  /** Otros ID con los que la tienda lo relaciona. */
  aliases?: string[];
  platform?: string;
  category?: string;
  /** Sin detalle en la API: solo aparece en búsquedas y en la web. */
  webOnly?: boolean;
}

/** PlayStation Store de mentira: responde según la ruta y anota lo que se le pide. */
function fakeStore(products: Record<string, FakeProduct>, status = 200) {
  const requests: string[] = [];
  const summary = (titleId: string, { name, platform, category }: FakeProduct) => ({
    id: productId(titleId),
    name,
    container_type: 'product',
    top_category: category ?? 'downloadable_game',
    playable_platform: [platform ?? 'PS4™'],
    metadata: { genre: { values: ['ADVENTURE'] } },
  });
  const detail = (titleId: string, product: FakeProduct) => ({
    ...summary(titleId, product),
    long_desc: `<b>Consulta PlayStation.com/bc.</b><br>Explora &amp; construye en ${product.name}.`,
    provider_name: 'Estudio',
    release_date: '2011-05-16T00:00:00Z',
    images: [{ type: 12, url: 'https://apollo2.dl.playstation.net/cdn/fondo.jpg' }],
    mediaList: {
      screenshots: [{ url: image('a.jpg') }, { url: 'https://malo.example/b.jpg' }],
    },
    metadata: { genre: { values: ['Aventura', 'Único'] } },
    star_rating: { total: '10', score: '4.15' },
  });
  const page = (titleId: string, { name }: FakeProduct) => {
    const script = (value: unknown) =>
      `<script type="application/json">${JSON.stringify(value)}</script>`;
    const key = `Product:${productId(titleId)}`;
    return [
      script({ otra: 'cosa' }),
      '<script type="application/json">roto</script>',
      script({ cache: { [key]: { name, publisherName: 'Editora', media: [null, { rol: 1 }] } } }),
      script({
        cache: {
          [key]: {
            descriptions: [{ type: 'LONG', value: 'Texto de la web.' }],
            localizedGenres: [{ value: 'Puzles' }],
            starRating: { averageRating: 4.5 },
            contentRating: { authority: 'PEGI', name: 'PEGI_16' },
            personalizedMeta: {
              media: [
                { role: 'PORTRAIT_BANNER', url: image('vertical.png') },
                { role: 'MASTER', url: image('cover.png') },
                { role: 'PREVIEW', type: 'VIDEO', url: 'https://malo.example/a.mp4' },
                { role: 'PREVIEW', type: 'IMAGE', url: image('previa.png') },
                { role: 'PREVIEW', type: 'VIDEO', url: image('trailer.mp4') },
                { role: 'PREVIEW', type: 'VIDEO', url: image('otro.mp4') },
              ],
            },
          },
        },
      }),
    ].join('');
  };
  const answer = (url: URL): Response => {
    if (url.hostname === 'image.api.playstation.com') return new Response(new Uint8Array(PNG));
    if (status !== 200) return new Response('', { status });
    const all = Object.entries(products);
    const api = /chihiro\/00_09_000\/(\w+)\/(\w\w)\/\w\w\/999\/(.+)$/.exec(url.pathname);
    if (api) {
      const [, kind, country, term] = api;
      const here = all.filter(([, { region }]) => (region ?? 'ES') === country);
      if (kind === 'tumbler') {
        return Response.json({
          links: [{ raro: true }, ...here.map((entry) => summary(...entry))],
        });
      }
      const found = here.find(
        ([titleId, { aliases, webOnly }]) =>
          !webOnly &&
          (kind === 'container'
            ? term === productId(titleId)
            : [titleId, ...(aliases ?? [])].includes(String(term).slice(0, 9))),
      );
      return found ? Response.json(detail(...found)) : new Response(null, { status: 204 });
    }
    const found = all.find(([titleId]) => url.pathname.endsWith(productId(titleId)));
    if (found) return new Response(page(...found));
    if (url.pathname.endsWith('/concept/77')) return new Response(productId('CUSA00010'));
    return new Response(null, { status: 302, headers: { location: '/es-es/error' } });
  };
  const provider = new PlayStationInfoProvider(async (input) => {
    requests.push(String(input));
    return answer(new URL(String(input)));
  });
  const find = (title: string, titleId: string | null = null, contentId: string | null = null) =>
    provider.find({ title, titleId, contentId }, signal);
  return { provider, find, requests };
}

describe('textos', () => {
  it('compara títulos sin marcas, signos ni consola', () => {
    expect(titleKey('Pokémon™: El Juego® – PS4')).toBe('pokemon el juego');
    expect(titleKey("Baldur's Gate 3")).toBe('baldurs gate 3');
    expect(titleKey('Juego - PlayStation®4 Edition')).toBe('juego');
    expect(titleKey('Juego (PS4™ y PS5™)')).toBe('juego');
  });

  it('convierte el HTML en texto', () => {
    expect(plainText('A &amp; B<br>&quot;C&quot; &#233;&#x1F600;')).toBe('A & B "C" é😀');
    expect(plainText('&#99999999;x')).toBe('x');
  });
});

describe('descripción de la tienda', () => {
  it('quita avisos, encabezados, listas y texto legal', () => {
    const html = [
      '<b>Para jugar en PS5, consulta PlayStation.com/bc.</b>',
      'Con este producto podrás descargar la versión digital para PS4™.<br/>',
      'EXPLORA <br/>Descubre un mundo enorme.<br/>- Modo foto.<br/>¡Y vuelve!',
      'Sujeto a los Términos de servicio.<br/>Otra frase legal.',
    ].join('<br/>');
    expect(storeDescription(html)).toBe('Descubre un mundo enorme. ¡Y vuelve!');
    expect(storeDescription('Sin punto final')).toBe('Sin punto final');
  });

  it('se queda en frases enteras', () => {
    const text = storeDescription('Una frase de ejemplo. '.repeat(100));
    expect(text.length).toBeLessThanOrEqual(600);
    expect(text.endsWith('ejemplo.')).toBe(true);
    expect(storeDescription('palabra '.repeat(200))).toMatch(/palabra…$/);
  });
});

it.each([
  ['PEGI_16', 16],
  ['USK_0', null],
  ['CERO_Z', null],
  ['ESRB_MATURE_17', 17],
  ['ESRB_TEEN', 13],
  ['ESRB_EVERYONE_10_PLUS', 10],
  ['ESRB_EVERYONE', 3],
])('ratingAge(%s)', (name, age) => {
  expect(ratingAge(name)).toBe(age);
});

describe('PlayStationInfoProvider', () => {
  it('busca por ID aunque el título sea otro y solo descarga imágenes de PlayStation', async () => {
    const { find, requests } = fakeStore({ CUSA00010: { name: 'Gran Juego™' } });
    const info = await find('dump_final_v2', 'CUSA00010');
    expect(info).toMatchObject({
      title: 'Gran Juego™',
      description: 'Explora & construye en Gran Juego™.',
      genres: ['Puzles'],
      developer: 'Estudio',
      year: 2011,
      score: 83,
      minAge: 16,
      cover: { mime: 'image/png' },
      backdrop: { mime: 'image/png' },
      trailer: image('trailer.mp4'),
    });
    expect(info?.screenshots).toHaveLength(1);
    const images = requests.filter((url) => !url.startsWith('https://store.playstation.com/'));
    expect(images.sort()).toEqual([
      'https://image.api.playstation.com/cdn/fondo.jpg?w=1920',
      'https://image.api.playstation.com/vulcan/ap/a.jpg?w=1280',
      'https://image.api.playstation.com/vulcan/ap/cover.png?w=720',
    ]);
  });

  it('prueba en otras regiones y empieza por la del paquete', async () => {
    const { find, requests } = fakeStore({ CUSA00010: { name: 'Gran Juego', region: 'MX' } });
    expect((await find('x', 'CUSA00010'))?.title).toBe('Gran Juego');
    requests.length = 0;
    await find('x', 'CUSA99999', 'JP0001-CUSA99999_00-GRANJUEGO0000000');
    expect(requests[0]).toContain('/JP/ja/');
  });

  it('prefiere el juego a un lote que lo incluye', async () => {
    const bundle = { name: 'Lote con monedas', aliases: ['CUSA00010'] };
    const both = fakeStore({
      CUSA00011: bundle,
      CUSA00010: { name: 'Gran Juego', region: 'MX' },
    });
    expect((await both.find('Gran Juego', 'CUSA00010'))?.title).toBe('Gran Juego');
    const only = fakeStore({ CUSA00011: bundle });
    expect((await only.find('Gran Juego', 'CUSA00010'))?.title).toBe('Lote con monedas');
  });

  it('usa la página web si la API no tiene el detalle', async () => {
    const { find } = fakeStore({ PPSA00010: { name: 'Nuevo', platform: 'PS5™', webOnly: true } });
    expect(await find('Nuevo')).toMatchObject({
      title: 'Nuevo',
      description: 'Texto de la web.',
      genres: ['Puzles'],
      developer: 'Editora',
      score: 90,
    });
    expect((await find('', null, productId('PPSA00010')))?.title).toBe('Nuevo');
  });

  it('por título no confunde continuaciones, complementos ni consolas antiguas', async () => {
    const { find, provider } = fakeStore({
      CUSA00012: { name: 'Gran Juego 2' },
      CUSA00013: { name: 'Gran Juego', category: 'add_on' },
      NPEB00014: { name: 'Gran Juego', platform: 'PS3™' },
    });
    expect(await find('Gran Juego')).toBeNull();
    // Si lo pide el usuario, sí vale el primer resultado.
    expect((await provider.lookup('Gran Juego', signal))?.title).toBe('Gran Juego 2');
  });

  it('acepta otra edición, un ID y las direcciones de la tienda', async () => {
    const { find, provider } = fakeStore({ CUSA00010: { name: 'Gran Juego' } });
    expect((await find('Gran Juego: Deluxe Edition'))?.title).toBe('Gran Juego');
    for (const query of [
      'cusa00010',
      productId('CUSA00010'),
      `https://store.playstation.com/es-es/product/${productId('CUSA00010')}`,
      'https://store.playstation.com/es-es/concept/77',
    ]) {
      expect((await provider.lookup(query, signal))?.title).toBe('Gran Juego');
    }
    expect(await provider.lookup('CUSA99999', signal)).toBeNull();
  });

  it('explica el límite de consultas', async () => {
    const { find } = fakeStore({}, 429);
    await expect(find('Gran Juego')).rejects.toThrow('Espera unos minutos');
  });
});

describe('almacén', () => {
  let root: string;
  let store: Store | undefined;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'vault5-store-'));
  });
  afterEach(async () => {
    store?.close();
    store = undefined;
    await rm(root, { recursive: true, force: true });
  });

  it('actualiza una base de datos de la 0.1 sin perder nada', () => {
    const file = join(root, 'vault5.sqlite');
    const old = new DatabaseSync(file);
    old.exec(MIGRATIONS[0] as string);
    old.exec('PRAGMA user_version = 1');
    const addedAt = '2026-12-30T10:00:00.000Z';
    old
      .prepare('INSERT INTO sources (id, name, kind, config, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('s', 'Disco', 'local', box.encrypt('{}'), addedAt);
    for (const id of ['leida', 'subida']) {
      old
        .prepare(
          `INSERT INTO games (id, source_id, path, title, platform, added_at)
           VALUES (?, 's', ?, ?, 'ps4', ?)`,
        )
        .run(id, `${id}.pkg`, `Juego ${id}`, addedAt);
      const updatedAt = Date.parse(addedAt) + (id === 'leida' ? 40 : 3_600_000);
      old
        .prepare('INSERT INTO covers (game_id, mime, data, updated_at) VALUES (?, ?, ?, ?)')
        .run(id, 'image/png', PNG, updatedAt);
    }
    old.close();

    store = new Store(file, box);
    expect(store.games.get('leida')).toMatchObject({
      title: 'Juego leida',
      description: '',
      genres: [],
      coverOrigin: 'package',
      coverRatio: 1,
    });
    expect(store.games.get('subida')?.coverOrigin).toBe('user');
    expect(store.media.getCover('subida')?.data.equals(PNG)).toBe(true);
  });

  it('vuelve a pedir las fichas con carátula de PlayStation Store anteriores a la 0.7', () => {
    const file = join(root, 'vault5.sqlite');
    const old = new DatabaseSync(file);
    for (const sql of MIGRATIONS.slice(0, 3)) old.exec(sql);
    old.exec(`PRAGMA user_version = 3;
      INSERT INTO sources (id, name, kind, config, created_at) VALUES ('s', 'D', 'local', '', '');`);
    for (const origin of ['provider', 'user']) {
      old
        .prepare(
          `INSERT INTO games (id, source_id, path, title, platform, added_at, description,
             info_checked_at) VALUES (?, 's', ?, '', 'ps4', '', 'Texto', '2026-01-01')`,
        )
        .run(origin, origin);
      old
        .prepare(
          'INSERT INTO covers (game_id, mime, data, updated_at, origin) VALUES (?, ?, ?, 0, ?)',
        )
        .run(origin, 'image/png', PNG, origin);
    }
    old.close();

    store = new Store(file, box);
    expect(store.games.withoutInfo(true)).toEqual(['provider']);
    expect(store.games.get('provider')).toMatchObject({ description: 'Texto', coverRatio: 1 });
  });

  it('compone Descubrir con lo reciente, lo valorado y los géneros', () => {
    store = new Store(':memory:', box);
    const source = store.sources.create('Disco', 'local', {});
    for (let index = 0; index < 8; index += 1) {
      const game = store.games.create({
        sourceId: source.id,
        path: `${index}.pkg`,
        title: `Juego ${index}`,
        titleId: null,
        contentId: null,
        version: null,
        platform: 'ps4',
        sizeBytes: 1,
      });
      store.games.update(game.id, {
        genres: index < 4 ? ['Acción'] : ['Puzles', 'Indie'].slice(0, index === 7 ? 2 : 1),
        ...(index < 3 ? { score: 70 + index } : {}),
      });
    }
    const last = store.games.list({
      search: 'Juego 2',
      platform: null,
      genre: null,
      ids: null,
      titleIds: null,
      missing: true,
      viewer: null,
      sort: 'title',
      page: 1,
      pageSize: 1,
    }).items[0];
    store.media.add(last?.id ?? '', 'backdrop', { mime: 'image/png', data: PNG }, 'user');

    const now = new Date('2026-12-30T10:00:00Z');
    const { featured, rows } = buildDiscover(store, now, null);
    expect(featured).toHaveLength(5);
    expect(featured[0]?.title).toBe('Juego 2');
    expect(rows.map(({ id }) => id)).toEqual([
      'recent',
      'picks',
      'rated',
      'genre:Acción',
      'genre:Puzles',
    ]);
    expect(rows[2]?.items.map(({ score }) => score)).toEqual([72, 71, 70]);
    const picks = (date: Date) =>
      buildDiscover(store as Store, date, null).rows[1]?.items.map(({ id }) => id);
    expect(picks(now)).toEqual(picks(new Date('2026-12-30T22:00:00Z')));
  });
});
