import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SecretBox } from '../src/crypto.ts';
import { buildDiscover } from '../src/discover.ts';
import { SteamInfoProvider, plainText, titleKey } from '../src/game-info.ts';
import { MIGRATIONS, Store } from '../src/store.ts';
import { PNG } from './fixtures.ts';

const signal = new AbortController().signal;
const box = new SecretBox('clave-de-prueba-0123456789abcdefghij');

/** Steam de mentira: responde según la ruta y anota lo que se le pide. */
function fakeSteam(names: Record<number, string>, status = 200) {
  const requests: string[] = [];
  const answer = (url: URL): Response => {
    if (url.hostname.endsWith('steamstatic.com')) return new Response(new Uint8Array(PNG));
    if (url.pathname.endsWith('/storesearch/')) {
      const items = Object.entries(names).map(([id, name]) => ({
        type: 'app',
        name,
        id: Number(id),
      }));
      return Response.json({ items }, { status });
    }
    if (url.pathname.endsWith('/appdetails')) {
      const id = url.searchParams.get('appids') ?? '';
      const data = {
        type: 'game',
        name: names[Number(id)],
        short_description: 'Explora &amp; <b>construye</b>.',
        developers: ['Estudio'],
        genres: [{ description: 'Aventura' }],
        release_date: { date: '16 MAY 2011' },
        metacritic: { score: 83 },
        screenshots: [
          { path_full: 'https://shared.akamai.steamstatic.com/a.jpg' },
          { path_full: 'https://malo.example/b.jpg' },
        ],
      };
      return Response.json({ [id]: { success: true, data } });
    }
    const assets = { asset_url_format: 'steam/${FILENAME}?t=1', library_capsule: 'cover.jpg' };
    return Response.json({ response: { store_items: [{ assets }] } });
  };
  const provider = new SteamInfoProvider(async (input) => {
    requests.push(String(input));
    return answer(new URL(String(input)));
  });
  return { provider, requests };
}

describe('textos', () => {
  it('compara títulos sin marcas, signos ni consola', () => {
    expect(titleKey('Pokémon™: El Juego® – PS4')).toBe('pokemon el juego');
    expect(titleKey("Baldur's Gate 3")).toBe('baldurs gate 3');
    expect(titleKey('Juego - PlayStation®4 Edition')).toBe('juego');
  });

  it('convierte el HTML en texto', () => {
    expect(plainText('A &amp; B<br>&quot;C&quot; &#233;&#x1F600;')).toBe('A & B "C" é😀');
    expect(plainText('&#99999999;x')).toBe('x');
  });
});

describe('SteamInfoProvider', () => {
  it('traduce la ficha y solo descarga imágenes de Steam', async () => {
    const { provider, requests } = fakeSteam({ 10: 'Gran Juego™' });
    const info = await provider.find('Gran juego', signal);
    expect(info).toMatchObject({
      title: 'Gran Juego™',
      description: 'Explora & construye .',
      genres: ['Aventura'],
      developer: 'Estudio',
      year: 2011,
      score: 83,
      cover: { mime: 'image/png' },
      backdrop: null,
    });
    expect(info?.screenshots).toHaveLength(1);
    expect(requests.some((url) => url.includes('malo.example'))).toBe(false);
  });

  it('no confunde un juego con su continuación', async () => {
    const { provider } = fakeSteam({ 10: 'Gran Juego 2', 11: 'Gran Juego Soundtrack' });
    expect(await provider.find('Gran Juego', signal)).toBeNull();
    // Si lo pide el usuario, sí vale el primer resultado.
    expect((await provider.lookup('Gran Juego', signal))?.title).toBe('Gran Juego 2');
  });

  it('ignora la edición y acepta la dirección de la tienda', async () => {
    const { provider } = fakeSteam({ 10: 'Gran Juego' });
    expect((await provider.find('Gran Juego: Deluxe Edition', signal))?.title).toBe('Gran Juego');
    const url = 'https://store.steampowered.com/app/10/Gran_Juego/';
    expect((await provider.lookup(url, signal))?.title).toBe('Gran Juego');
  });

  it('explica el límite de consultas', async () => {
    const { provider } = fakeSteam({}, 429);
    await expect(provider.find('Gran Juego', signal)).rejects.toThrow('Espera unos minutos');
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
    expect(store.getGame('leida')).toMatchObject({
      title: 'Juego leida',
      description: '',
      genres: [],
      coverOrigin: 'package',
    });
    expect(store.getGame('subida')?.coverOrigin).toBe('user');
    expect(store.getCover('subida')?.data.equals(PNG)).toBe(true);
  });

  it('compone Descubrir con lo reciente, lo valorado y los géneros', () => {
    store = new Store(':memory:', box);
    const source = store.createSource('Disco', 'local', {});
    for (let index = 0; index < 8; index += 1) {
      const game = store.createGame({
        sourceId: source.id,
        path: `${index}.pkg`,
        title: `Juego ${index}`,
        titleId: null,
        contentId: null,
        version: null,
        platform: 'ps4',
        sizeBytes: 1,
      });
      store.updateGame(game.id, {
        genres: index < 4 ? ['Acción'] : ['Puzles', 'Indie'].slice(0, index === 7 ? 2 : 1),
        ...(index < 3 ? { score: 70 + index } : {}),
      });
    }
    const last = store.listGames({
      search: 'Juego 2',
      platform: null,
      genre: null,
      ids: null,
      sort: 'title',
      page: 1,
      pageSize: 1,
    }).items[0];
    store.addMedia(last?.id ?? '', 'backdrop', { mime: 'image/png', data: PNG }, 'user');

    const now = new Date('2026-12-30T10:00:00Z');
    const { featured, rows } = buildDiscover(store, now);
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
      buildDiscover(store as Store, date).rows[1]?.items.map(({ id }) => id);
    expect(picks(now)).toEqual(picks(new Date('2026-12-30T22:00:00Z')));
  });
});
