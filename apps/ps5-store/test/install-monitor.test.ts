/** Compila `install_monitor.c` para el ordenador, con una consola simulada. Necesita Linux y `cc`. */
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SOURCE = join(import.meta.dirname, '../payloads/install_monitor.c');
const CONTENT_ID = 'EP0001-CUSA00001_00-VAULT5TESTGAME01';

describe.skipIf(process.platform !== 'linux')('install-monitor.elf', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'vault5-monitor-'));
    await mkdir(join(root, 'data/vault5/install'), { recursive: true });
    execFileSync('cc', [
      ...['-std=gnu11', '-O2', '-Wall', '-Wextra', '-Werror', '-DVAULT5_HOST_TEST'],
      ...[`-DROOT="${root}"`, '-DLOCK_PORT=34906', '-DPOLL_MS=5'],
      ...['-o', join(root, 'monitor'), SOURCE],
    ]);
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  const LIVE_ID = 'EP0001-CUSA00002_00-VAULT5TESTGAME02';
  const URL = 'http://192.168.1.9:8787/api/v1/live/1/firma/a.pkg';
  const follow = (contentId: string, env = {}) => run(`VIM1\n${contentId}\n`, env);
  const live = (url = URL, env = {}) => run(`VLI1\n${url}\nJuego ñu\n-\n`, env);

  function run(request: string, env: Record<string, string> = {}): Promise<string> {
    const child = spawn(join(root, 'monitor'), { env });
    let output = '';
    child.stdout.on('data', (data: Buffer) => (output += data.toString()));
    child.stdin.write(request);
    return new Promise((resolve) => child.once('close', () => resolve(output)));
  }
  const status = async () =>
    (await readFile(join(root, 'data/vault5/install/status.txt'), 'utf8')).trim();

  it('anota el avance hasta el último byte', async () => {
    expect(await follow(CONTENT_ID)).toBe('ready\n');
    expect(await status()).toBe(`10 100 100 done ${CONTENT_ID}`);
  });

  it('distingue un fallo de una instalación que deja de aparecer', async () => {
    await follow(CONTENT_ID, { TEST_ERROR: '1' });
    expect(await status()).toBe(`3 30 100 failed ${CONTENT_ID}`);
    await follow(CONTENT_ID, { TEST_POLLS: '4' });
    expect(await status()).toBe(`24 40 100 lost ${CONTENT_ID}`);
  });

  it('no atiende un ID que no lo es', async () => {
    expect(await follow('../../x')).toBe('');
  });

  it('entrega una dirección a la consola y sigue lo que esta empieza', async () => {
    expect(await live()).toBe('ready\n');
    expect(await readFile(join(root, 'install.txt'), 'utf8')).toBe(`${URL}|Juego ñu|`);
    expect(await status()).toBe(`10 100 100 done ${LIVE_ID}`);
  });

  it('cuenta con qué código rechaza la consola una dirección', async () => {
    await live(URL, { TEST_INSTALL: '80b2116f' });
    expect(await status()).toBe('0 0 0 refused 80b2116f');
  });

  it('no confunde la instalación nueva con una anterior del mismo juego', async () => {
    await live(URL, { TEST_STALE: '4' });
    expect(await status()).toBe(`10 100 100 done ${LIVE_ID}`);
  });

  it.each(['/data/otro.pkg', 'file:///data/otro.pkg', 'http://nas/otro.bin', 'http://nas/a b.pkg'])(
    'no acepta %s',
    async (url) => {
      expect(await live(url)).toBe('');
    },
  );
});
