/** Compila `title_launcher.c` para el ordenador, con una consola simulada. Necesita Linux y `cc`. */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const SOURCE = join(import.meta.dirname, '../payloads/title_launcher.c');
const PORT = 34907;
const STORE = 'PPSA99105';
const GAME = 'CUSA00001';

describe.skipIf(process.platform !== 'linux')('title-launcher.elf', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'vault5-launcher-'));
    await mkdir(join(root, 'data/vault5'), { recursive: true });
    execFileSync('cc', [
      ...['-std=gnu11', '-O2', '-Wall', '-Wextra', '-Werror', '-DVAULT5_HOST_TEST'],
      ...[`-DROOT="${root}"`, `-DLOCK_PORT=${PORT}`, '-DPOLL_MS=5'],
      ...['-o', join(root, 'launcher'), SOURCE],
    ]);
  });
  afterAll(() => rm(root, { recursive: true, force: true }));
  beforeEach(async () => {
    for (const name of ['calls', 'running', 'data/vault5/launch.txt']) {
      await rm(join(root, name), { force: true });
    }
  });

  function send(request = `VTL1\n${STORE}\n${GAME}\n`, env: Record<string, string> = {}) {
    const child = spawn(join(root, 'launcher'), { env });
    let output = '';
    child.stdout.on('data', (data: Buffer) => (output += data.toString()));
    // Puede terminar sin haberlo leído todo.
    child.stdin.on('error', () => undefined);
    child.stdin.write(request);
    const code = new Promise<number | null>((resolve) => child.once('close', resolve));
    return { code, output: () => output };
  }
  const read = async (name: string) => {
    const path = join(root, name);
    return existsSync(path) ? (await readFile(path, 'utf8')).trim() : null;
  };

  it('espera a que se cierre la tienda y abre el juego', async () => {
    await writeFile(join(root, 'running'), '');
    const { code, output } = send();
    await vi.waitFor(() => expect(output()).toBe('ready\n'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await read('calls')).toBeNull();
    await rm(join(root, 'running'));
    expect(await code).toBe(0);
    expect(await read('calls')).toBe(`launch ${GAME}`);
  });

  it('insiste si la consola aún no está lista', async () => {
    expect(await send(undefined, { TEST_REFUSALS: '3' }).code).toBe(0);
    expect(await read('calls')).toBe(`launch ${GAME}`);
    expect(await read('data/vault5/launch.txt')).toBeNull();
  });

  it('si el juego no se abre, lo anota y vuelve a la tienda', async () => {
    expect(await send(undefined, { TEST_REFUSALS: '8' }).code).toBe(1);
    expect(await read('data/vault5/launch.txt')).toBe(`${GAME} 80940005`);
    expect(await read('calls')).toBe(`launch ${STORE}`);
  });

  it('contesta al diagnóstico sin abrir nada', async () => {
    const { code, output } = send('VTL1\nping\n');
    expect(await code).toBe(0);
    expect(output()).toBe('pong\n');
    expect(await read('calls')).toBeNull();
  });

  it.each(['NPXS40047', '../../etc', 'CUSA0000x'])('no abre %s', async (title) => {
    const { code, output } = send(`VTL1\n${STORE}\n${title}\n`);
    expect(await code).toBe(1);
    expect(output()).toBe('');
    expect(await read('calls')).toBeNull();
  });

  it('no atiende dos peticiones a la vez', async () => {
    const holder = createServer();
    await new Promise<void>((resolve) => holder.listen(PORT, '127.0.0.1', resolve));
    const { code, output } = send();
    expect(await code).toBe(1);
    expect(output()).toBe('busy\n');
    await new Promise((resolve) => holder.close(resolve));
  });
});
