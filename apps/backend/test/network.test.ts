import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  admin,
  app,
  call,
  connectConsole,
  firstGame,
  login,
  PASSWORD,
  root,
  scanLibrary,
  withServer,
} from './api-server.ts';

withServer();

describe('por red', () => {
  it('emite el progreso por SSE y sirve el panel', async () => {
    const base = await app.server.listen({ host: '127.0.0.1', port: 0 });
    const panel = await fetch(`${base}/`);
    expect(panel.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await panel.text()).toContain('Vault5');
    expect((await fetch(`${base}/admin/constructor`)).status).toBe(404);

    const events = await fetch(`${base}/api/v1/admin/events`, {
      headers: { authorization: `Bearer ${admin}` },
    });
    await scanLibrary();
    let received = '';
    const decoder = new TextDecoder();
    for await (const chunk of events.body ?? []) {
      received += decoder.decode(chunk, { stream: true });
      if (received.includes('"state":"completed"')) break;
    }
    expect(received).toContain('event: job');
  });

  it('avisa en directo de lo que termina en una consola, aunque se acabe de conectar', async () => {
    const base = await app.server.listen({ host: '127.0.0.1', port: 0 });
    const events = await fetch(`${base}/api/v1/admin/events`, {
      headers: { authorization: `Bearer ${admin}` },
    });
    const token = await connectConsole();
    for (const state of ['installing', 'failed']) {
      const job = { id: 'a', gameId: 'g', title: 'Uno', state, fraction: null, message: 'Falló.' };
      await call('POST', '/console/sync', { token, body: { received: [], jobs: [job] } });
    }
    let received = '';
    const decoder = new TextDecoder();
    for await (const chunk of events.body ?? []) {
      received += decoder.decode(chunk, { stream: true });
      if (received.includes('"state":"failed"')) break;
    }
    expect(received).toContain(
      'event: finished\ndata: {"device":"Salón","title":"Uno","message":"Falló."}',
    );
  });

  it('deja de emitir al cerrar la sesión', async () => {
    const base = await app.server.listen({ host: '127.0.0.1', port: 0 });
    const token = await login('nadie', PASSWORD);
    const events = await fetch(`${base}/api/v1/admin/events`, {
      headers: { authorization: `Bearer ${token}` },
    });
    await call('DELETE', '/session', { token });
    await scanLibrary();
    expect(await events.text()).not.toContain('event: job');
  });

  it('descarga por HTTP un fichero de varios bloques', async () => {
    const big = Buffer.alloc(5_000_000, 'vault5');
    await writeFile(join(root, 'library/grande prueba.pkg'), big);
    await scanLibrary();
    const base = await app.server.listen({ host: '127.0.0.1', port: 0 });
    const { downloadPath } = await firstGame('grande');
    const response = await fetch(base + downloadPath, {
      headers: { authorization: `Bearer ${admin}`, range: 'bytes=7-4999990' },
    });
    expect(Buffer.from(await response.arrayBuffer()).equals(big.subarray(7, 4_999_991))).toBe(true);
  });
});
