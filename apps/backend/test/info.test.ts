import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseDiscover, parseGamePage, parseGenres } from '@vault5/contracts';
import { describe, expect, it } from 'vitest';
import { PNG } from './fixtures.ts';
import {
  admin,
  app,
  call,
  connectConsole,
  firstGame,
  info,
  restart,
  root,
  scanLibrary,
  sony,
  storeInfo,
  TRAILER,
  withServer,
  VIDEO,
  waitFor,
} from './api-server.ts';

withServer();

describe('fichas', () => {
  const finished = () =>
    waitFor(() => expect(app.jobs.list().every((job) => job.finishedAt)).toBe(true));
  const send = (method: 'PUT' | 'POST', url: string, payload = PNG) =>
    app.server.inject({
      method,
      url: `/api/v1/admin${url}`,
      headers: { authorization: `Bearer ${admin}`, 'content-type': 'image/png' },
      payload,
    });

  it('no consulta fuera hasta que se pide', async () => {
    await scanLibrary();
    expect(app.jobs.list()).toHaveLength(1);
    expect((await call('GET', '/admin/info')).json()).toEqual({
      mode: 'manual',
      pending: 2,
      missing: 2,
    });
    expect((await call('POST', '/admin/info')).statusCode).toBe(202);
    await finished();
    expect(app.jobs.list()[0]?.message).toBe('1 de 2 fichas encontradas');
    expect((await call('GET', '/admin/info')).json()).toMatchObject({ pending: 0, missing: 1 });

    const game = await firstGame();
    expect(game).toMatchObject({ description: info.description, year: 2020, score: 85 });
    expect(game.screenshots).toHaveLength(2);
    for (const path of [game.backdropPath, ...game.screenshots]) {
      const response = await app.server.inject({ url: path ?? '' });
      expect(response.rawPayload.equals(PNG)).toBe(true);
    }
    const [first, second] = game.screenshots;
    const swapped = (first ?? '').replace(
      /media\/[^?]+/,
      /media\/[^?]+/.exec(second ?? '')?.[0] ?? '',
    );
    expect((await app.server.inject({ url: swapped })).statusCode).toBe(403);
  });

  it('respeta lo escrito a mano salvo que se elija otra ficha', async () => {
    await scanLibrary();
    const { id } = await firstGame();
    await call('PATCH', `/admin/games/${id}`, { body: { description: 'La mía', genres: ['Mío'] } });
    await call('POST', `/admin/games/${id}/info`);
    await finished();
    expect(await firstGame()).toMatchObject({ description: 'La mía', genres: ['Mío'], score: 85 });
    await call('POST', `/admin/games/${id}/info`, { body: { query: 'Otro título' } });
    await finished();
    const game = await firstGame();
    expect(game).toMatchObject({ title: 'Juego de prueba', description: 'Ficha de Otro título' });
    expect(game.screenshots).toHaveLength(2);
  });

  it('con «auto» busca tras escanear y con «off» no permite buscar', async () => {
    await app.server.close();
    restart({ VAULT5_GAME_INFO: 'auto' });
    await scanLibrary();
    await finished();
    expect((await firstGame()).description).toBe(info.description);

    await app.server.close();
    restart({ VAULT5_GAME_INFO: 'off' });
    expect((await call('POST', '/admin/info')).json()).toMatchObject({
      error: { code: 'INFO_DISABLED' },
    });
  });

  describe('de PlayStation Store', () => {
    const get = (path: string | null, headers = {}) =>
      app.server.inject({ url: path ?? '', headers });
    const find = async () => {
      sony.down = false;
      sony.requests.length = 0;
      await scanLibrary();
      const { id } = await firstGame();
      await call('POST', `/admin/games/${id}/info`, { body: { query: 'de Sony' } });
      await finished();
      return firstGame();
    };

    it('manda a la consola a la dirección original y no guarda nada', async () => {
      const game = await find();
      expect(game.coverRatio).toBe(1);
      for (const [path, url] of [
        [game.coverPath, storeInfo.cover?.url],
        [game.backdropPath, storeInfo.backdrop?.url],
        [game.screenshots[1] ?? null, storeInfo.screenshots[1]?.url],
        [game.trailerPath, TRAILER],
      ] as const) {
        const response = await get(path);
        expect(response.statusCode).toBe(302);
        expect(response.headers.location).toBe(url);
      }
      expect(sony.requests).toEqual([]);
      const forged = game.trailerPath?.replace(/sig=(.)/, (_, c) => `sig=${c === 'A' ? 'B' : 'A'}`);
      expect((await get(forged ?? '')).statusCode).toBe(403);
      await expect(readdir(join(root, 'trailers'))).rejects.toThrow();
    });

    it('si la consola no llega a ella, lo pasa el servidor', async () => {
      const game = await find();
      const cover = await get(`${game.coverPath}&via=server`);
      expect(cover.rawPayload.equals(PNG)).toBe(true);
      const part = await get(`${game.trailerPath}&via=server`, { range: 'bytes=2-5' });
      expect(part.statusCode).toBe(206);
      expect(part.headers['content-range']).toBe(`bytes 2-5/${VIDEO.length}`);
      expect(part.rawPayload.equals(VIDEO.subarray(2, 6))).toBe(true);
      sony.down = true;
      const failed = await get(`${game.trailerPath}&via=server`);
      expect(failed.json()).toMatchObject({ error: { code: 'STORE_UNREACHABLE' } });
    });

    it('al elegir guardarlo, lo descarga y lo sirve sin volver a conectar', async () => {
      const game = await find();
      expect(
        (await call('PATCH', '/admin/settings', { body: { saveMedia: true } })).json(),
      ).toMatchObject({ saveMedia: true });
      await finished();
      expect(app.jobs.list()[0]?.message).toBe('5 de 5 ficheros guardados');
      sony.down = true;
      for (const path of [game.coverPath, game.backdropPath, ...game.screenshots]) {
        expect((await get(path)).rawPayload.equals(PNG)).toBe(true);
      }
      const trailer = await get(game.trailerPath, { range: 'bytes=0-3' });
      expect(trailer.statusCode).toBe(206);
      expect(trailer.headers['content-type']).toBe('video/mp4');
      expect(trailer.rawPayload.equals(VIDEO.subarray(0, 4))).toBe(true);

      // Al quitarlo no queda el fichero.
      expect(await readdir(join(root, 'trailers'))).toHaveLength(1);
      await call('DELETE', `/admin/games/${game.id}/trailer`);
      expect(await readdir(join(root, 'trailers'))).toEqual([]);
      expect((await firstGame()).trailerPath).toBeNull();
    });

    it('con el ajuste activado se guarda al buscar la ficha', async () => {
      await call('PATCH', '/admin/settings', { body: { saveMedia: true } });
      await finished();
      const game = await find();
      expect(await readdir(join(root, 'trailers'))).toHaveLength(1);
      expect((await get(game.coverPath)).statusCode).toBe(200);
    });

    it('dice cuántos no se han podido guardar', async () => {
      const game = await find();
      sony.down = true;
      await call('PATCH', '/admin/settings', { body: { saveMedia: true } });
      await finished();
      expect(app.jobs.list()[0]).toMatchObject({ state: 'failed' });
      expect(app.jobs.list()[0]?.message).toContain('0 de 5');
      expect((await get(game.trailerPath)).statusCode).toBe(302);
      expect(await readdir(join(root, 'trailers'))).toEqual([]);
    });
  });

  it('permite subir y quitar imágenes', async () => {
    await scanLibrary();
    const { id } = await firstGame();
    expect((await send('PUT', `/games/${id}/backdrop`)).statusCode).toBe(200);
    expect((await send('PUT', `/games/${id}/backdrop`)).statusCode).toBe(200);
    const added = await send('POST', `/games/${id}/screenshots`);
    const { media } = added.json<{ media: { id: string; kind: string }[] }>();
    expect(media.map(({ kind }) => kind)).toEqual(['backdrop', 'screenshot']);
    expect((await send('POST', `/games/${id}/screenshots`, Buffer.from('x'))).statusCode).toBe(415);
    await call('DELETE', `/admin/games/${id}/media/${media[1]?.id}`);
    expect((await firstGame()).screenshots).toHaveLength(0);
  });

  it('sirve Descubrir, los géneros y los filtros a la consola', async () => {
    await scanLibrary();
    const token = await connectConsole();
    await call('POST', '/admin/info');
    await finished();
    const get = async (url: string) => (await call('GET', url, { token })).json<unknown>();
    const discover = parseDiscover(await get('/discover'));
    expect(discover.featured[0]?.title).toBe('Juego de prueba');
    expect(discover.rows[0]).toMatchObject({ id: 'recent' });
    expect(parseGenres(await get('/genres'))).toEqual([
      { name: 'Aventura', count: 1 },
      { name: 'Indie', count: 1 },
    ]);
    expect(parseGamePage(await get('/games?genre=Indie')).total).toBe(1);
    const { id } = await firstGame();
    expect(parseGamePage(await get(`/games?ids=${id},no-existe`)).total).toBe(1);
    expect(parseGamePage(await get('/games?ids=')).total).toBe(0);
  });
});
