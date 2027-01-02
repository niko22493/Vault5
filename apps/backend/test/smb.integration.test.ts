/**
 * Prueba contra un servidor Samba real. Solo se ejecuta si existe
 * VAULT5_TEST_SMB_HOST; en GitHub Actions lo define el trabajo `smb`.
 * El recurso debe contener `juegos/uno.pkg` con el contenido de `sampleData(700001)`
 * y `juegos/muchos` con 1500 ficheros.
 */
import { connect, createServer, type AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { describe, expect, it } from 'vitest';
import { connectSmb } from '../src/providers/smb-session.ts';
import { SmbProvider, smbConfigSchema } from '../src/providers/smb.ts';
import { sampleData } from './servers.ts';

const { env } = process;

describe.skipIf(!env.VAULT5_TEST_SMB_HOST)('SMB contra Samba', () => {
  const provider = (password = env.VAULT5_TEST_SMB_PASSWORD, connect = connectSmb) =>
    new SmbProvider(
      smbConfigSchema.parse({
        host: env.VAULT5_TEST_SMB_HOST,
        port: env.VAULT5_TEST_SMB_PORT ?? 445,
        share: env.VAULT5_TEST_SMB_SHARE,
        username: env.VAULT5_TEST_SMB_USER,
        password,
        path: 'juegos',
      }),
      connect,
    );
  const game = sampleData(700_001);

  it('conecta, lista y consulta', async () => {
    expect(await provider().check()).toContain('Conexión correcta');
    expect(await provider().list('')).toContainEqual({
      name: 'uno.pkg',
      path: 'uno.pkg',
      type: 'file',
      size: game.length,
    });
    expect(await provider().stat('uno.pkg')).toMatchObject({ size: game.length });
  });

  it('lista una carpeta que ocupa varias páginas', async () => {
    const names = (await provider().list('muchos')).map(({ name }) => name);
    expect(new Set(names).size).toBe(1500);
  });

  it.each([
    [0, game.length - 1],
    [65_000, 400_000],
    [700_000, 700_000],
  ])('lee el rango %i-%i', async (start, end) => {
    const parts: Buffer[] = [];
    for await (const part of await provider().open('uno.pkg', { start, end })) {
      parts.push(part as Buffer);
    }
    expect(Buffer.concat(parts).equals(game.subarray(start, end + 1))).toBe(true);
  });

  it('lee el fichero entero muchas veces sin que se corte la conexión', async () => {
    for (let index = 0; index < 200; index += 1) {
      let size = 0;
      for await (const part of await provider().open('uno.pkg')) size += (part as Buffer).length;
      expect(size).toBe(game.length);
    }
  });

  it('rechaza una respuesta alterada por el camino', async () => {
    const proxy = createServer((client) => {
      const server = connect(Number(env.VAULT5_TEST_SMB_PORT ?? 445), env.VAULT5_TEST_SMB_HOST);
      client.pipe(server);
      server.on('data', (data: Buffer) => {
        // Solo los datos del fichero llegan en trozos tan grandes.
        if (data.length > 10_000) data[data.length - 1]! ^= 1;
        client.write(data);
      });
      server.on('error', () => client.destroy());
      client.on('error', () => server.destroy());
      client.on('close', () => server.destroy());
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const { port } = proxy.address() as AddressInfo;
    const nas = provider(undefined, (connection) =>
      connectSmb({ ...connection, host: '127.0.0.1', port }),
    );
    const stream = await nas.open('uno.pkg', { start: 0, end: 59_999 });
    await expect(buffer(stream)).rejects.toThrow(/signature verify failed|decrypt failed/);
    proxy.close();
  });

  it('hace muchas cosas seguidas con la misma sesión', async () => {
    let sessions = 0;
    const nas = provider(undefined, (connection) => {
      sessions += 1;
      return connectSmb(connection);
    });
    const release = nas.hold();
    for (let index = 0; index < 20; index += 1) {
      const start = index * 1000;
      const parts: Buffer[] = [];
      for await (const part of await nas.open('uno.pkg', { start, end: start + 99_999 })) {
        parts.push(part as Buffer);
      }
      expect(Buffer.concat(parts).equals(game.subarray(start, start + 100_000))).toBe(true);
      expect((await nas.list('muchos')).length).toBe(1500);
      await expect(nas.stat('nada.pkg')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    await release();
    expect(sessions).toBeLessThanOrEqual(2);
  });

  it('distingue credenciales y rutas incorrectas', async () => {
    await expect(provider('mala').check()).rejects.toMatchObject({ code: 'AUTH' });
    await expect(provider().stat('nada.pkg')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
