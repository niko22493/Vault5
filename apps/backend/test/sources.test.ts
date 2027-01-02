import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { app, call, env, restart, root, signIn, withServer, waitFor } from './api-server.ts';

withServer();

describe('orígenes', () => {
  const ftp = {
    name: 'NAS',
    kind: 'ftp',
    config: { host: 'nas.local', username: 'yo', password: 'muy-secreta' },
  };

  it('nunca devuelve secretos y los guarda cifrados', async () => {
    const created = await call('POST', '/admin/sources', { body: ftp });
    expect(created.json()).toMatchObject({ storedSecrets: ['password'], config: { port: 21 } });
    expect((await call('GET', '/admin/sources')).body).not.toContain('muy-secreta');
    await app.server.close();
    expect(await readFile(join(root, 'vault5.sqlite'), 'latin1')).not.toContain('muy-secreta');
    restart();
    expect(app.store.sources.list()[0]?.config.password).toBe('muy-secreta');
  });

  it('conserva la contraseña al editar otros campos', async () => {
    const { id } = (await call('POST', '/admin/sources', { body: ftp })).json<{ id: string }>();
    await call('PATCH', `/admin/sources/${id}`, { body: { config: { port: 2121 } } });
    expect(app.store.sources.get(id)?.config).toMatchObject({
      port: 2121,
      password: 'muy-secreta',
    });
  });

  it('con otra clave, pide las credenciales de nuevo sin perder nada más', async () => {
    const local = { name: 'Disco', kind: 'local', config: {} };
    await call('POST', '/admin/sources', { body: local });
    const { id } = (await call('POST', '/admin/sources', { body: ftp })).json<{ id: string }>();
    const restartWith = async (key: string) => {
      await app.server.close();
      restart({ VAULT5_SECRET_KEY: key });
      await signIn();
    };
    const list = async () =>
      (await call('GET', '/admin/sources')).json<{ name: string; locked: boolean }[]>();
    await restartWith('otra-clave-de-prueba-9876543210zyxwvu');
    expect(await list()).toMatchObject([
      { name: 'Disco', locked: false },
      { name: 'NAS', locked: true, storedSecrets: [] },
    ]);
    const test = await call('POST', `/admin/sources/${id}/test`);
    expect(test.json<{ error: { message: string } }>().error.message).toContain(
      'VAULT5_SECRET_KEY',
    );

    // El escaneo programado avisa en ese origen y sigue con los demás.
    app.schedule.check(new Date(Date.now() + 7 * 60 * 60_000));
    await waitFor(() =>
      expect(Object.fromEntries(app.jobs.list().map((job) => [job.label, job.state]))).toEqual({
        'Escanear Disco': 'completed',
        'Escanear NAS': 'failed',
      }),
    );

    // Cambiar el nombre no borra lo cifrado: con la clave anterior vuelve a servir.
    await call('PATCH', `/admin/sources/${id}`, { body: { name: 'NAS viejo' } });
    await restartWith(env.VAULT5_SECRET_KEY);
    expect(app.store.sources.get(id)).toMatchObject({
      name: 'NAS viejo',
      locked: false,
      config: { password: 'muy-secreta' },
    });

    await restartWith('otra-clave-de-prueba-9876543210zyxwvu');
    const config = { password: 'nueva' };
    const saved = await call('PATCH', `/admin/sources/${id}`, { body: { config } });
    expect(saved.json()).toMatchObject({ locked: false, storedSecrets: ['password'] });
    expect(app.store.sources.get(id)).toMatchObject({ locked: false, config });
  });

  it('valida la configuración de cada tipo', async () => {
    for (const body of [
      { name: 'x', kind: 'gopher', config: {} },
      { name: 'x', kind: 'http', config: { baseUrl: 'file:///etc/passwd' } },
      { name: 'x', kind: 'sftp', config: { host: 'nas', username: 'yo' } },
      { name: '', kind: 'local', config: {} },
    ]) {
      const response = await call('POST', '/admin/sources', { body });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } });
    }
  });
});
