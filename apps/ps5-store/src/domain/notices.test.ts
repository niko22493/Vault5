import type { GameSummary } from '@vault5/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ApiClient } from './api-client.ts';
import type { Disk } from './disks.ts';
import { AppError } from './errors.ts';
import { Notices, type NoticeInput } from './notices.ts';
import { game, memoryFiles } from './test-data.ts';
import { NewGames, SpaceWatch } from './watchers.ts';

const installed = (title: string): NoticeInput => ({ kind: 'installed', title, text: 'Instalado' });

describe('Notices', () => {
  let memory: ReturnType<typeof memoryFiles>;
  /** Las esperas en marcha: se cumplen a mano. */
  let pending: { ms: number; end: () => void }[];
  beforeEach(() => {
    memory = memoryFiles();
    pending = [];
  });
  const create = () =>
    new Notices(
      memory.files,
      (ms) => new Promise<void>((resolve) => void pending.push({ ms, end: resolve })),
      () => 1000,
    );
  /** Cumple la espera actual y devuelve lo que duraba. */
  const pass = async () => {
    const wait = pending.shift();
    wait?.end();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return wait?.ms;
  };
  /** El aviso en pantalla termina de verse y de irse. */
  const finish = async () => {
    await pass();
    await pass();
  };

  it('espera a que la tienda se vea, y enseña uno cada vez', async () => {
    const notices = create();
    notices.add(installed('A'));
    expect(notices.state.toast).toBeNull();
    notices.start();
    notices.add({ kind: 'removed', title: 'B', text: 'Desinstalado' });
    expect(notices.state.toast?.title).toBe('A');
    await pass();
    expect(notices.state).toMatchObject({ toast: { title: 'A' }, leaving: true });
    await pass();
    expect(notices.state).toMatchObject({ toast: { title: 'B' }, leaving: false });
    await finish();
    expect(notices.state.toast).toBeNull();
    notices.add(installed('C'));
    expect(notices.state.toast?.title).toBe('C');
  });

  it('junta los que terminan casi a la vez, pero los guarda por separado', async () => {
    const notices = create();
    notices.start();
    for (const title of ['A', 'B', 'C']) notices.add(installed(title));
    notices.add({ kind: 'new', title: 'D', text: 'Nuevo' });
    await finish();
    expect(notices.state.toast).toMatchObject({
      title: '2 instalaciones terminadas',
      text: 'B, C',
    });
    await finish();
    expect(notices.state.toast?.title).toBe('D');
    expect(notices.state.recent.map(({ title }) => title)).toEqual(['D', 'C', 'B', 'A']);
  });

  it('deja más tiempo para leer un fallo', async () => {
    const notices = create();
    notices.start();
    notices.add(installed('A'));
    const short = (await pass()) ?? 0;
    await pass();
    notices.add({ kind: 'failed', title: 'B', text: 'No hay espacio' });
    expect(await pass()).toBeGreaterThan(short);
  });

  it('uno con la misma clave sustituye al anterior', async () => {
    const notices = create();
    notices.add({ kind: 'offline', title: 'Sin servidor', text: '', key: 'server' });
    notices.add({ kind: 'online', title: 'Con servidor', text: '', key: 'server' });
    expect(notices.state.recent.map(({ kind }) => kind)).toEqual(['online']);
    notices.start();
    expect(notices.state.toast?.kind).toBe('online');
    await finish();
    expect(notices.state.toast).toBeNull();
  });

  it('recuerda los últimos y cuántos no se han visto', () => {
    const notices = create();
    for (let index = 0; index < 50; index += 1) notices.add(installed(`Juego ${index}`));
    const again = create();
    expect(again.state).toMatchObject({ toast: null, unseen: 40 });
    expect(again.state.recent).toHaveLength(40);
    again.add(installed('Otro'));
    expect(again.state.recent[0]?.id).toBe(51);
    again.markSeen();
    expect(create().state.unseen).toBe(0);
    again.clear();
    expect(create().state.recent).toEqual([]);
  });

  it('ignora un fichero dañado', () => {
    memory.files.writeFile('/d/vault5/notices.json', '{"recent":[null,{"kind":"x"}],"unseen":9}');
    expect(create().state).toMatchObject({ recent: [], unseen: 0 });
  });
});

describe('NewGames', () => {
  const at = (id: string, day: number): GameSummary =>
    game(id, { addedAt: `2026-01-0${day}T00:00:00.000Z` });
  function setup() {
    const { files } = memoryFiles();
    const seen: NoticeInput[] = [];
    let items: GameSummary[] = [at('a', 1)];
    let total = 1;
    const client = { games: async () => ({ items, total }) } as unknown as ApiClient;
    const create = () => new NewGames(files, (notice) => void seen.push(notice));
    const set = (next: GameSummary[], all = next.length) => {
      items = next;
      total = all;
    };
    return { create, client, seen, set };
  }

  it('la primera vez toma nota, y después avisa solo de lo nuevo', async () => {
    const { create, client, seen, set } = setup();
    await create().check('p', client);
    expect(seen).toEqual([]);
    set([at('b', 2), at('a', 1)]);
    // También de lo que entró con la tienda cerrada.
    const news = create();
    await news.check('p', client);
    await news.check('p', client);
    expect(seen).toMatchObject([{ kind: 'new', title: 'Juego b', gameId: 'b' }]);
  });

  it('junta varios y dice si puede haber más', async () => {
    const { create, client, seen, set } = setup();
    const news = create();
    await news.check('p', client);
    set([at('c', 3), at('b', 2), at('a', 1)]);
    await news.check('p', client);
    set([at('e', 5), at('d', 4)], 90);
    await news.check('p', client);
    expect(seen.map(({ title }) => title)).toEqual([
      '2 juegos nuevos en el servidor',
      '2+ juegos nuevos en el servidor',
    ]);
    expect(seen[0]?.text).toBe('Juego c, Juego b');
  });

  it('un servidor vacío también cuenta como visto, y sin red no pasa nada', async () => {
    const { create, client, seen, set } = setup();
    const news = create();
    set([]);
    await news.check('p', client);
    const broken = { games: () => Promise.reject(new AppError('NETWORK', 'x')) };
    await news.check('p', broken as unknown as ApiClient);
    set([at('a', 1)]);
    await news.check('p', client);
    expect(seen).toHaveLength(1);
  });
});

describe('SpaceWatch', () => {
  it('avisa una vez, y otra si se libera y se vuelve a llenar', () => {
    const seen: NoticeInput[] = [];
    let free = 5e9;
    const disk = (): Disk => ({ root: '/data', label: 'Interno', total: 1e12, free });
    const watch = new SpaceWatch(
      () => [disk()],
      (notice) => void seen.push(notice),
    );
    watch.check();
    watch.check();
    expect(seen).toMatchObject([{ kind: 'space', text: 'Interno: 5 GB libres' }]);
    free = 90e9;
    watch.check();
    free = 5e9;
    watch.check();
    expect(seen).toHaveLength(2);
  });
});
