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

  function run(contentId: string, env: Record<string, string> = {}): Promise<string> {
    const child = spawn(join(root, 'monitor'), { env });
    let output = '';
    child.stdout.on('data', (data: Buffer) => (output += data.toString()));
    child.stdin.write(`VIM1\n${contentId}\n`);
    return new Promise((resolve) => child.once('close', () => resolve(output)));
  }
  const status = async () =>
    (await readFile(join(root, 'data/vault5/install/status.txt'), 'utf8')).trim();

  it('anota el avance hasta el último byte', async () => {
    expect(await run(CONTENT_ID)).toBe('ready\n');
    expect(await status()).toBe('10 100 100 done');
  });

  it('distingue un fallo de una instalación que deja de aparecer', async () => {
    await run(CONTENT_ID, { TEST_ERROR: '1' });
    expect(await status()).toBe('3 30 100 failed');
    await run(CONTENT_ID, { TEST_POLLS: '4' });
    expect(await status()).toBe('14 40 100 lost');
  });

  it('no atiende un ID que no lo es', async () => {
    expect(await run('../../x')).toBe('');
  });
});
