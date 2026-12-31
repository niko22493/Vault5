/** Compila `store_updater.c` para el ordenador, con una consola simulada. Necesita Linux y `cc`. */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const SOURCE = join(import.meta.dirname, '../payloads/store_updater.c');
const PORT = 34905;
const TITLE = 'PPSA99105';
const INSTALL = 'install /user/data/vault5/update/vault5.pkg []';

/** Cabeceras de un paquete de PS5, sin contenido. */
function fakePackage(contentId: string): Buffer {
  const file = Buffer.alloc(0x1000);
  file.write('\x7fFIH', 0, 'latin1');
  file.writeBigUInt64LE(0x200n, 0x58);
  file.write('\x7fCNT', 0x200, 'latin1');
  file.write(contentId, 0x240, 'latin1');
  return file;
}

describe.skipIf(process.platform !== 'linux')('store-updater.elf', () => {
  let root: string;
  let folder: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'vault5-updater-'));
    folder = join(root, 'data/vault5/update');
    await mkdir(folder, { recursive: true });
    execFileSync('cc', [
      ...['-std=gnu11', '-O2', '-Wall', '-Wextra', '-Werror', '-DVAULT5_HOST_TEST'],
      ...[`-DROOT="${root}"`, `-DLOCK_PORT=${PORT}`, '-DPOLL_MS=5'],
      ...['-o', join(root, 'updater'), SOURCE],
    ]);
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  beforeEach(async () => {
    for (const name of ['calls', 'running']) await rm(join(root, name), { force: true });
    await writeFile(join(folder, 'result.txt'), 'de un intento anterior');
    await writeFile(join(folder, 'vault5.pkg'), fakePackage(`IV9999-${TITLE}_00-VAULT5STORE00000`));
  });

  function send(env: Record<string, string> = {}, request = `VUP1\n${TITLE}\n`) {
    const child = spawn(join(root, 'updater'), { env });
    let output = '';
    child.stdout.on('data', (data: Buffer) => (output += data.toString()));
    child.stdin.write(request);
    const code = new Promise<number | null>((resolve) => child.once('close', resolve));
    return { code, output: () => output };
  }
  const read = async (path: string) =>
    existsSync(path) ? (await readFile(path, 'utf8')).trim() : null;
  const calls = async () => (await read(join(root, 'calls')))?.split('\n') ?? [];
  const result = () => read(join(folder, 'result.txt'));

  it('espera a que se cierre la tienda, instala y la abre cuando ha terminado', async () => {
    await writeFile(join(root, 'running'), '');
    const { code, output } = send();
    await vi.waitFor(() => expect(output()).toBe('ready\n'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await calls()).toEqual([]);

    await rm(join(root, 'running'));
    expect(await code).toBe(0);
    expect(await calls()).toEqual([INSTALL, 'installed', `launch ${TITLE}`]);
    expect(await result()).toBeNull();
  });

  it.each([
    ['no hay instalador', { TEST_LOAD: '80020002' }, 'service 80020002', []],
    ['la consola lo rechaza', { TEST_INSTALL: '80B2116F' }, 'refused 80b2116f', [INSTALL]],
    ['falla a mitad', { TEST_ERROR: '80990015' }, 'failed 80990015', [INSTALL]],
    ['no informa', { TEST_UNREADABLE: '1' }, 'status ffffffff', [INSTALL]],
  ])('si %s, lo anota y abre la versión anterior', async (_name, env, expected, before) => {
    expect(await send(env).code).toBe(1);
    expect(await result()).toBe(expected);
    expect(await calls()).toEqual([...before, `launch ${TITLE}`]);
  });

  it('no instala el paquete de otra aplicación ni atiende otra petición', async () => {
    await writeFile(
      join(folder, 'vault5.pkg'),
      fakePackage('EP0001-PPSA00001_00-OTRAAPLICACION00'),
    );
    const other = send();
    expect(await other.code).toBe(1);
    expect(other.output()).toBe('invalid\n');
    expect(await send({}, `VUP1\n../../x\n`).code).toBe(1);
    expect(await calls()).toEqual([]);
  });

  it('no se ejecuta dos veces a la vez', async () => {
    const holder = createServer();
    await new Promise<void>((resolve) => holder.listen(PORT, '127.0.0.1', resolve));
    const second = send();
    expect(await second.code).toBe(1);
    expect(second.output()).toBe('busy\n');
    await new Promise((resolve) => holder.close(resolve));
  });
});
