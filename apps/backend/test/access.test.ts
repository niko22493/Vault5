import { parseHealth, parseLoginRequest, parseLoginRequestState } from '@vault5/contracts';
import { describe, expect, it } from 'vitest';
import {
  admin,
  app,
  call,
  connectConsole,
  login,
  PASSWORD,
  restart,
  withServer,
} from './api-server.ts';

withServer();

describe('acceso', () => {
  it('solo la salud es pública', async () => {
    expect(parseHealth((await call('GET', '/health', { token: null })).json()).apiVersion).toBe(1);
    for (const url of ['/games', '/games/x/download', '/admin/sources', '/admin/events']) {
      expect((await call('GET', url, { token: null })).statusCode, url).toBe(401);
      expect((await call('GET', url, { token: 'falso' })).statusCode, url).toBe(401);
    }
  });

  it('entra con usuario y contraseña, sin decir cuál de los dos falla', async () => {
    const attempt = async (username: string, password: string) =>
      (await call('POST', '/login', { token: null, body: { username, password } })).json<unknown>();
    expect(await attempt('NADIE', PASSWORD)).toMatchObject({ username: 'nadie', role: 'admin' });
    const wrong = await attempt('nadie', 'otra');
    expect(wrong).toMatchObject({ error: { code: 'INVALID_LOGIN' } });
    expect(await attempt('no-existe', PASSWORD)).toEqual(wrong);
    await call('DELETE', '/session');
    expect((await call('GET', '/session')).statusCode).toBe(401);
  });

  it('una consola conectada ve el catálogo, pero no administra', async () => {
    const token = await connectConsole();
    expect((await call('GET', '/games', { token })).statusCode).toBe(200);
    expect((await call('GET', '/admin/sources', { token })).statusCode).toBe(403);
    expect((await call('GET', '/session', { token })).statusCode).toBe(403);
    const [device] = (await call('GET', '/admin/devices')).json<{ id: string }[]>();
    expect(device).toMatchObject({ name: 'Salón', username: 'nadie', connected: false });
    await call('DELETE', `/admin/devices/${device?.id}`);
    expect((await call('GET', '/games', { token })).statusCode).toBe(401);
  });

  it('conecta una consola aprobando su código desde el navegador', async () => {
    const ask = async () =>
      parseLoginRequest(
        (
          await call('POST', '/console/login-requests', {
            token: null,
            body: { deviceName: 'Salón' },
          })
        ).json(),
      );
    const claim = async (id: string) =>
      parseLoginRequestState(
        (await call('POST', '/console/login-requests/claim', { token: null, body: { id } })).json(),
      );
    const answer = (code: string, approve: boolean, token = admin) =>
      call('POST', `/login-requests/${code}`, { token, body: { approve } });

    const first = await ask();
    expect(first.path).toBe(`/admin/#entrar/${first.code}`);
    expect(await claim(first.id)).toEqual({ status: 'pending' });
    expect((await call('GET', `/login-requests/${first.code}`, { token: null })).statusCode).toBe(
      401,
    );
    expect((await call('GET', `/login-requests/${first.code}`)).json()).toEqual({
      deviceName: 'Salón',
    });
    expect((await answer(first.code, true)).statusCode).toBe(204);
    // Ya respondida: no se puede aprobar dos veces.
    expect((await answer(first.code, true)).statusCode).toBe(404);
    const state = await claim(first.id);
    if (state.status !== 'approved') throw new Error(state.status);
    expect((await call('GET', '/games', { token: state.token })).statusCode).toBe(200);
    expect(await claim(first.id)).toEqual({ status: 'denied' });

    const second = await ask();
    // Una consola no puede dejar entrar a otra.
    expect((await answer(second.code, true, state.token)).statusCode).toBe(403);
    await answer(second.code, false);
    expect(await claim(second.id)).toEqual({ status: 'denied' });
  });

  it('gestiona las cuentas y conserva siempre un administrador', async () => {
    const create = (body: object) => call('POST', '/admin/users', { body });
    const ana = { username: 'Ana', password: 'clave-de-ana', role: 'user' };
    const { id } = (await create(ana)).json<{ id: string }>();
    expect((await create({ ...ana, username: 'ANA' })).statusCode).toBe(409);
    expect((await create({ ...ana, username: 'Eva', password: 'corta' })).statusCode).toBe(400);
    expect((await call('GET', '/admin/users')).body).not.toContain('scrypt');

    const session = await login('ana', ana.password);
    expect((await call('GET', '/admin/users', { token: session })).statusCode).toBe(403);
    const console = await connectConsole('ana', ana.password);

    await call('PATCH', `/admin/users/${id}`, { body: { password: 'otra-clave-de-ana' } });
    expect((await call('GET', '/session', { token: session })).statusCode).toBe(401);
    expect((await call('GET', '/games', { token: console })).statusCode).toBe(200);
    expect((await call('DELETE', `/admin/users/${id}`)).statusCode).toBe(204);
    expect((await call('GET', '/games', { token: console })).statusCode).toBe(401);

    const [last] = (await call('GET', '/admin/users')).json<{ id: string }[]>();
    expect((await call('DELETE', `/admin/users/${last?.id}`)).statusCode).toBe(409);
    const demote = await call('PATCH', `/admin/users/${last?.id}`, { body: { role: 'user' } });
    expect(demote.statusCode).toBe(409);
  });

  it('las variables de entorno solo se aplican cuando cambian', async () => {
    const [user] = (await call('GET', '/admin/users')).json<{ id: string }[]>();
    await call('PATCH', `/admin/users/${user?.id}`, { body: { password: 'puesta en el panel' } });
    await app.server.close();
    restart();
    expect(await login('nadie', 'puesta en el panel')).toBeTypeOf('string');
    await app.server.close();
    restart({ VAULT5_ADMIN_PASSWORD: 'recuperada desde fuera' });
    expect(await login('nadie', 'recuperada desde fuera')).toBeTypeOf('string');
    expect(await login('nadie', 'puesta en el panel')).toBeUndefined();
  });

  it('frena los intentos repetidos', async () => {
    const body = { username: 'nadie', password: 'incorrecta' };
    const attempt = () => call('POST', '/login', { token: null, body });
    for (let index = 0; index < 10; index += 1) expect((await attempt()).statusCode).toBe(401);
    expect((await attempt()).statusCode).toBe(429);
  });

  it('frena también los intentos simultáneos, y acertar no cuenta', async () => {
    for (let index = 0; index < 12; index += 1) {
      expect(await login('nadie', PASSWORD)).toBeTypeOf('string');
    }
    const body = { username: 'nadie', password: 'incorrecta' };
    const attempts = await Promise.all(
      Array.from({ length: 30 }, () => call('POST', '/login', { token: null, body })),
    );
    const evaluated = attempts.filter(({ statusCode }) => statusCode === 401);
    expect(evaluated).toHaveLength(10);
  });

  it('una sesión caducada no deja fuera a los demás', async () => {
    for (let index = 0; index < 15; index += 1) {
      expect((await call('GET', '/session', { token: 'caducada' })).statusCode).toBe(401);
    }
    expect((await call('GET', '/session')).statusCode).toBe(200);
    expect(await login('nadie', PASSWORD)).toBeTypeOf('string');
  });

  it('los códigos no se pueden adivinar, cambiar de respuesta ni agotar', async () => {
    const ask = async () => {
      const body = { deviceName: 'Salón' };
      const response = await call('POST', '/console/login-requests', { token: null, body });
      return parseLoginRequest(response.json());
    };
    const status = async (id: string) => {
      const response = await call('POST', '/console/login-requests/claim', {
        token: null,
        body: { id },
      });
      return parseLoginRequestState(response.json()).status;
    };
    const answer = async (code: string, approve: boolean) =>
      (await call('POST', `/login-requests/${code}`, { body: { approve } })).statusCode;

    const rejected = await ask();
    expect(await answer(rejected.code, false)).toBe(204);
    expect(await answer(rejected.code, true)).toBe(404);
    expect(await status(rejected.id)).toBe('denied');

    // Quien pide muchos pierde los suyos más antiguos, pero nadie se queda sin poder entrar.
    const first = await ask();
    let last = first;
    for (let index = 0; index < 20; index += 1) last = await ask();
    expect(await status(first.id)).toBe('denied');
    expect(await status(last.id)).toBe('pending');

    const codes = Array.from({ length: 10 }, (_, index) => `AAAA-AA${index}A`);
    for (const code of codes) await answer(code, true);
    expect(await answer(last.code, true)).toBe(429);
    expect(await status(last.id)).toBe('pending');
  });

  it('CORS solo para los orígenes configurados', async () => {
    const preflight = (origin: string) =>
      call('OPTIONS', '/games', { token: null, headers: { origin } });
    const allowed = await preflight('http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-headers']).toContain('Authorization');
    const denied = await preflight('https://malo.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
