import { describe, expect, it } from 'vitest';
import type { AppError } from '../domain/errors.ts';
import { memoryFiles } from '../domain/test-data.ts';
import { followCopy, installLive, MONITOR_STATUS } from './copy-monitor.ts';

describe('seguimiento de la copia', () => {
  const ID = 'EP0001-CUSA00001_00-VAULT5TESTGAME01';
  /** Una consola que anota cada línea en una consulta distinta. */
  function monitor(lines: string[], answer: string | null) {
    const { files, content } = memoryFiles({ [MONITOR_STATUS]: 'resto de otra vez' });
    const requests: string[] = [];
    const launch = (request: string) => {
      requests.push(request);
      return answer;
    };
    const delay = async () => {
      const line = lines.shift();
      if (line !== undefined) content.set(MONITOR_STATUS, line);
    };
    return { deps: { files, launch, delay }, requests };
  }
  function follow(lines: string[], answer: string | null = 'ready\n') {
    const { deps } = monitor(
      lines.map((line) => `${line} ${ID}`),
      answer,
    );
    const seen: (number | null)[] = [];
    return { result: followCopy(deps, ID, ({ fraction }) => seen.push(fraction)), seen };
  }

  it('llega hasta el final', async () => {
    const { result, seen } = follow(['1 0 0 copying', '2 50 100 copying', '3 100 100 done']);
    expect(await result).toBe('completed');
    expect(seen).toEqual([null, 0.5, 1]);
  });

  it('ante la duda conserva el paquete', async () => {
    expect(await follow([], null).result).toBe('playable');
    expect(await follow(['1 5 100 copying']).result).toBe('playable');
    expect(await follow(['1 5 100 lost']).result).toBe('playable');
    await expect(follow(['1 5 100 failed']).result).rejects.toMatchObject({
      code: 'INSTALL_FAILED',
    });
  });
});

describe('instalación en directo', () => {
  const ID = 'EP0001-CUSA00001_00-VAULT5TESTGAME01';
  function live(lines: string[], { answer = 'ready\n' as string | null, started = false } = {}) {
    const { files, content } = memoryFiles();
    const events: unknown[] = [];
    const deps = {
      files,
      launch: (request: string) => {
        events.push(request);
        return answer;
      },
      delay: async () => {
        const line = lines.shift();
        if (line !== undefined) content.set(MONITOR_STATUS, line);
      },
    };
    const request = { url: 'http://nas/a.pkg', name: 'Uno\nDos', contentId: ID, started };
    const result = installLive(
      deps,
      request,
      (contentId) => events.push(contentId),
      ({ fraction, playable }) => events.push([fraction, playable]),
    );
    return { result, events };
  }

  it('empieza, dice cuándo se puede jugar y termina', async () => {
    const { result, events } = live([
      '0 0 0 starting -',
      `0 0 0 copying ${ID}`,
      `1 40 100 copying ${ID}`,
      `2 60 100 playable ${ID}`,
      `3 100 100 done ${ID}`,
    ]);
    expect(await result).toBe('completed');
    expect(events).toEqual([
      `VLI1\nhttp://nas/a.pkg\nUno Dos\n${ID}\n`,
      ID,
      [null, false],
      [0.4, false],
      [0.6, true],
      [1, true],
    ]);
  });

  it('distingue lo que no empezó de lo que se perdió de vista', async () => {
    const code = (options: Parameters<typeof live>[1], ...lines: string[]) =>
      live(lines, options).result.catch((error: AppError) => error.code);
    expect(await code({}, '0 0 0 refused 80b2116f')).toBe('LIVE_REFUSED');
    expect(await code({ answer: null })).toBe('LIVE_REFUSED');
    expect(await code({ answer: 'busy' })).toBe('LIVE_REFUSED');
    expect(await code({}, `1 5 100 copying ${ID}`)).toBe('LIVE_LOST');
    expect(await code({}, `1 5 100 failed ${ID}`)).toBe('INSTALL_FAILED');
    await expect(live(['0 0 0 refused 80b2116f']).result).rejects.toThrow('0x80B2116F');
  });

  it('al reabrir la tienda sigue la que ya estaba en marcha', async () => {
    const { result, events } = live([`90 100 100 done ${ID}`], { answer: 'busy', started: true });
    expect(await result).toBe('completed');
    expect(events).toEqual([`VIM1\n${ID}\n`, [1, true]]);
    const other = live(['9 1 100 copying OTRO'], { answer: 'busy', started: true });
    await expect(other.result).rejects.toMatchObject({ code: 'LIVE_LOST' });
  });
});
