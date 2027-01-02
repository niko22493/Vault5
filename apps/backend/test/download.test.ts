import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseGameFiles, parseGamePage } from '@vault5/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseRange } from '../src/download.ts';
import { fakeSfo, PNG } from './fixtures.ts';
import {
  app,
  call,
  connectConsole,
  firstGame,
  type Method,
  pkg,
  root,
  scanLibrary,
  withServer,
  waitFor,
} from './api-server.ts';

withServer();

describe('descarga', () => {
  it.each([
    ['bytes=0-9', { start: 0, end: 9 }],
    ['bytes=90-', { start: 90, end: 99 }],
    ['bytes=90-500', { start: 90, end: 99 }],
    ['bytes=-10', { start: 90, end: 99 }],
    ['bytes=100-', 'invalid'],
    ['bytes=-0', 'invalid'],
    ['bytes=9-5', null],
    ['bytes=0-1,5-6', null],
    ['otra=0-1', null],
    [undefined, null],
  ])('parseRange(%s)', (header, expected) => {
    expect(parseRange(header, 100)).toEqual(expected);
  });

  it('entrega completo, por partes y reanuda', async () => {
    await scanLibrary();
    const token = await connectConsole();
    const { id } = await firstGame();
    const get = (headers = {}, method: Method = 'GET') =>
      call(method, `/games/${id}/download`, { token, headers });

    const full = await get();
    expect(full.statusCode).toBe(200);
    expect(full.rawPayload.equals(pkg)).toBe(true);
    const { etag } = full.headers;

    const head = await get({}, 'HEAD');
    expect(head.headers).toMatchObject({ 'content-length': String(pkg.length), etag });
    expect(head.rawPayload).toHaveLength(0);

    const part = await get({ range: 'bytes=1000-', 'if-range': String(etag) });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 1000-${pkg.length - 1}/${pkg.length}`);
    expect(part.rawPayload.equals(pkg.subarray(1000))).toBe(true);

    expect((await get({ range: 'bytes=1000-', 'if-range': '"viejo"' })).statusCode).toBe(200);
    expect((await get({ range: 'bytes=99999999-' })).statusCode).toBe(416);
  });

  it('sirve el paquete al instalador de la consola con una dirección firmada', async () => {
    await scanLibrary();
    // Solo tiene sentido para una consola: el panel no recibe ninguna.
    expect((await firstGame()).livePath).toBeNull();
    const { livePath } = await firstGame('prueba', await connectConsole());
    if (livePath === null) throw new Error('Falta la dirección');
    expect(livePath).toMatch(/\.pkg$/);
    const get = (path: string, headers = {}, method: Method = 'GET') =>
      call(method, path.slice(7), { token: null, headers });

    // El instalador añade parámetros propios y pregunta antes con HEAD.
    const head = await get(`${livePath}?product=0&serverIpAddr=10.0.0.2`, {}, 'HEAD');
    expect(head.headers).toMatchObject({
      'content-length': String(pkg.length),
      'accept-ranges': 'bytes',
      'cache-control': 'private',
    });
    const modified = String(head.headers['last-modified']);
    expect(modified).toMatch(/GMT$/);
    const part = await get(livePath, { range: 'bytes=10-19', 'if-range': modified });
    expect(part.statusCode).toBe(206);
    expect(part.rawPayload.equals(pkg.subarray(10, 20))).toBe(true);

    expect((await get(livePath.replace(/pkg$/, 'crc'))).statusCode).toBe(404);
    expect((await get(livePath.replace(/live\/\d/, 'live/9'))).statusCode).toBe(403);
    const { livePath: other } = await firstGame('Otro', await connectConsole());
    const swapped = livePath.replace(/[^/]+$/, String(other?.split('/').at(-1)));
    expect((await get(swapped)).statusCode).toBe(403);
  });

  it('explica que el fichero ya no está en el origen', async () => {
    await scanLibrary();
    const { id } = await firstGame();
    await rm(join(root, 'library/uno.pkg'));
    const response = await call('GET', `/games/${id}/download`);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: 'SOURCE_NOT_FOUND' } });
  });
});

describe('juegos en imagen o carpeta', () => {
  const folder = 'library/PPSA00077-app';
  const param = (version: string) =>
    JSON.stringify({
      titleId: 'PPSA00077',
      contentVersion: version,
      ageLevel: { default: 18, ES: 16 },
      localizedParameters: { defaultLanguage: 'es-ES', 'es-ES': { titleName: 'En carpeta' } },
    });
  beforeEach(async () => {
    await mkdir(join(root, folder, 'sce_sys'), { recursive: true });
    await mkdir(join(root, folder, 'datos/niveles'), { recursive: true });
    await writeFile(join(root, folder, 'eboot.bin'), Buffer.alloc(1000, 3));
    await writeFile(join(root, folder, 'datos/niveles/uno dos.dat'), 'contenido');
    await writeFile(join(root, folder, 'datos/vacio'), '');
    // Dentro de un juego no se buscan otros.
    await writeFile(join(root, folder, 'datos/extra.pkg'), pkg);
    await writeFile(join(root, folder, 'sce_sys/param.json'), param('01.000.000'));
    await writeFile(join(root, folder, 'sce_sys/icon0.png'), PNG);
    await writeFile(join(root, 'library/Montado [CUSA00088] v1.20.ffpkg'), Buffer.alloc(3000, 5));
  });

  it('los cataloga con sus datos', async () => {
    await scanLibrary();
    expect(await firstGame('carpeta')).toMatchObject({
      title: 'En carpeta',
      titleId: 'PPSA00077',
      platform: 'ps5',
      format: 'folder',
      version: '01.000.000',
      livePath: null,
    });
    expect((await firstGame('carpeta')).coverPath).not.toBeNull();
    expect(await firstGame('Montado')).toMatchObject({
      title: 'Montado',
      titleId: 'CUSA00088',
      format: 'image',
      version: '1.20',
      sizeBytes: 3000,
      livePath: null,
    });
    expect(parseGamePage((await call('GET', '/games')).json()).total).toBe(4);
  });

  it('sirve sus ficheros uno a uno, y nada de fuera', async () => {
    await scanLibrary();
    const token = await connectConsole();
    const { id } = await firstGame('carpeta');
    const get = (path: string) => call('GET', `/games/${id}/${path}`, { token });
    const list = parseGameFiles((await get('files')).json());
    expect(list).toMatchObject({ name: 'PPSA00077-app', total: 6 });
    expect(list.files.map(({ path }) => path)).toContain('datos/niveles/uno dos.dat');
    expect(parseGameFiles((await get('files?from=5')).json()).files).toHaveLength(1);
    expect((await get('files/datos/niveles/uno%20dos.dat')).body).toBe('contenido');
    for (const path of ['..%2F..%2Funo.pkg', '../../uno.pkg', 'datos', 'no-existe']) {
      expect((await get(`files/${path}`)).statusCode, path).toBe(404);
    }
    // Una tienda anterior intentaría instalarlo como un paquete.
    expect((await get('download')).statusCode).toBe(409);
    expect((await call('POST', `/admin/games/${id}/verify`)).statusCode).toBe(409);

    const image = await firstGame('Montado');
    const files = parseGameFiles((await call('GET', `/games/${image.id}/files`, { token })).json());
    expect(files.name).toBe('Montado [CUSA00088] v1.20.ffpkg');
    const path = encodeURIComponent(files.files[0]?.path ?? '');
    const part = await call('GET', `/games/${image.id}/files/${path}`, {
      token,
      headers: { range: 'bytes=10-19' },
    });
    expect(part.statusCode).toBe(206);
  });

  it('nota cuándo cambian y cuándo faltan', async () => {
    const sourceId = await scanLibrary();
    const scan = async () => {
      const { id } = (await call('POST', `/admin/sources/${sourceId}/scan`)).json<{ id: string }>();
      await waitFor(() =>
        expect(app.jobs.list().find((job) => job.id === id)?.state).toBe('completed'),
      );
    };
    const before = await firstGame('carpeta');
    await scan();
    expect((await firstGame('carpeta')).sizeBytes).toBe(before.sizeBytes);
    await writeFile(join(root, folder, 'sce_sys/param.json'), param('01.500.000'));
    await writeFile(join(root, folder, 'eboot.bin'), Buffer.alloc(5000, 3));
    await scan();
    expect(await firstGame('carpeta')).toMatchObject({
      id: before.id,
      version: '01.500.000',
      sizeBytes: Number(before.sizeBytes) + 4000,
    });
    await rm(join(root, folder), { recursive: true });
    await scan();
    expect((await call('GET', '/admin/missing')).json()).toEqual(['En carpeta']);
  });

  it('una carpeta de PS4 se añade por su ruta', async () => {
    const path = 'library/CUSA00099';
    await mkdir(join(root, path, 'sce_sys'), { recursive: true });
    await writeFile(join(root, path, 'eboot.bin'), 'x');
    const sfo = fakeSfo({ TITLE: 'De PS4', TITLE_ID: 'CUSA00099', PARENTAL_LEVEL: 5 });
    await writeFile(join(root, path, 'sce_sys/param.sfo'), sfo);
    const source = await call('POST', '/admin/sources', {
      body: { name: 'Disco', kind: 'local', config: {} },
    });
    const { id: sourceId } = source.json<{ id: string }>();
    const add = (body: object) => call('POST', '/admin/games', { body: { sourceId, ...body } });
    expect((await add({ path: 'CUSA00099' })).json()).toMatchObject({
      title: 'De PS4',
      format: 'folder',
      minAge: 12,
    });
    expect((await add({ path: 'sub' })).statusCode).toBe(404);
  });
});
