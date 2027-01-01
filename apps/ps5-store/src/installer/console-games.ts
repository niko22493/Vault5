import type { HttpRequest } from '../domain/api-client.ts';
import { AppError } from '../domain/errors.ts';
import type { InstalledSource, InstalledTitle } from '../domain/installed.ts';
import { asRecord } from '../domain/json-file.ts';
import type { GameMounter, InstallerAvailability } from './types.ts';
import { msg, t, tr } from '../i18n/index.ts';

/** API de ShadowMount+ (docs/api.md de su rama 1.7). Solo escucha dentro de la consola. */
const SHADOWMOUNT = 'http://127.0.0.1:10101/api/v1';
/** Lo más que admite `Http.request`. */
const MAX_BYTES = 4 * 1024 * 1024;
const APPS = '/user/app';
const TITLE_ID = /^(CUSA|PPSA)\d{5}$/;

const POLL_MS = 3_000;
/** Busca cada 15 s y espera a que lo encontrado lleve 10 s sin cambiar. */
const MOUNT_POLLS = 40;
const UNINSTALL_POLLS = 40;
/** Borrar una carpeta de cien gigas en un disco lento lleva su tiempo. */
const DELETE_POLLS = 400;

/** Los motivos de ShadowMount+ que se pueden explicar. */
const REASONS: Record<string, string> = {
  game_active: msg`El juego está abierto. Ciérralo y vuelve a intentarlo.`,
};

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
const size = (value: unknown) => (typeof value === 'number' && value > 0 ? value : null);
const lastName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export interface ConsoleGamesOptions {
  request: HttpRequest;
  files: { readDir(path: string): { name: string }[] };
  delay(ms: number): Promise<void>;
  /** ID de la propia tienda, que no se puede desinstalar a sí misma. */
  ownId: string;
}

/**
 * Lo instalado según ShadowMount+, que también monta y desinstala. Sin él se miran las carpetas de la
 * consola, que dicen qué juegos hay pero nada más.
 *
 * TODO(ps5): comprobar en una consola que las respuestas traen los campos de su documentación, que la
 * tienda puede leer `/user/app`, y que monta lo que se deja en `homebrew` sin reiniciar nada.
 */
export class ConsoleGames implements InstalledSource, GameMounter {
  private readonly options: ConsoleGamesOptions;

  constructor(options: ConsoleGamesOptions) {
    this.options = options;
  }

  async list(): Promise<InstalledTitle[]> {
    try {
      return (await this.games())
        .filter((game) => game.installed === true && TITLE_ID.test(String(game.title_id)))
        .map((game) => {
          const titleId = String(game.title_id);
          const format =
            game.source_type === 'folder' || game.source_type === 'image'
              ? game.source_type
              : 'pkg';
          const ownsFiles = format !== 'pkg' && game.can_manage_source === true;
          return {
            titleId,
            title: text(game.title_name),
            format,
            sizeBytes: size(game.app_db_size_bytes) ?? size(game.size_bytes),
            path: ownsFiles ? text(game.path) : null,
            canUninstall: game.can_uninstall === true && titleId !== this.options.ownId,
            version: text(game.version),
            hasPatch: game.has_patch === true,
          };
        });
    } catch {
      return this.options.files
        .readDir(APPS)
        .filter(({ name }) => TITLE_ID.test(name))
        .map(({ name }) => ({
          titleId: name,
          title: null,
          format: 'pkg',
          sizeBytes: null,
          path: null,
          canUninstall: false,
          version: null,
          hasPatch: false,
        }));
    }
  }

  async patchVersion(titleId: string): Promise<string | null> {
    const patch = asRecord((await this.ask('games/info', { title_id: titleId })).patch);
    return patch.installed === false ? null : text(patch.version);
  }

  async uninstall({ titleId, path }: InstalledTitle): Promise<void> {
    await this.ask('games/uninstall', { title_id: titleId });
    const gone = await this.wait(UNINSTALL_POLLS, async () => {
      const games = await this.games();
      return !games.some((game) => game.title_id === titleId && game.installed === true);
    });
    if (!gone) {
      throw new AppError('UNINSTALL_FAILED', t`La consola no ha terminado de desinstalarlo.`);
    }
    // Si se quedara la imagen o la carpeta, ShadowMount+ lo volvería a añadir.
    if (path === null) return;
    const { job_id: job, source_missing: missing } = await this.ask('games/delete', {
      title_id: titleId,
      confirm: true,
    });
    if (missing === true) return;
    const deleted = await this.wait(DELETE_POLLS, async () => {
      const { state } = await this.ask('games/storage/status', { job_id: job });
      if (state === 'failed' || state === 'cancelled') {
        throw new AppError('UNINSTALL_FAILED', t`ShadowMount+ no ha podido borrar ${path}.`);
      }
      return state === 'completed' || state === 'idle';
    });
    if (!deleted) {
      throw new AppError('UNINSTALL_FAILED', t`ShadowMount+ sigue borrando ${path}.`);
    }
  }

  async checkAvailability(): Promise<InstallerAvailability> {
    try {
      await this.games();
      return { available: true };
    } catch {
      const reason = t`Este juego no es un paquete: hace falta ShadowMount+ 1.7 en marcha para montarlo.`;
      return { available: false, reason };
    }
  }

  async version(): Promise<string> {
    return text((await this.ask('version', {})).shadowmount_version) ?? '?';
  }

  async mount({ path, titleId }: { path: string; titleId: string | null }): Promise<void> {
    try {
      await this.ask('scan', { reset_attempts: true });
    } catch {
      // También busca por su cuenta cada pocos segundos.
    }
    const name = lastName(path);
    const mounted = await this.wait(MOUNT_POLLS, async () =>
      (await this.games()).some(
        (game) =>
          game.installed === true &&
          game.source_type !== 'pkg' &&
          (lastName(text(game.path) ?? '') === name || game.title_id === titleId),
      ),
    );
    if (mounted) return;
    throw new AppError(
      'NOT_MOUNTED',
      t`El juego está en ${path}, pero ShadowMount+ no lo ha añadido. Mira sus avisos y reintenta.`,
    );
  }

  private async games(): Promise<Record<string, unknown>[]> {
    const { games } = await this.ask('games', { include_size: false });
    if (!Array.isArray(games)) throw new Error('respuesta desconocida');
    return games.map(asRecord);
  }

  /** Repite la pregunta hasta que se cumpla. Un fallo suelto de la conexión no la interrumpe. */
  private async wait(polls: number, check: () => Promise<boolean>): Promise<boolean> {
    for (let poll = 0; poll < polls; poll += 1) {
      await this.options.delay(POLL_MS);
      try {
        if (await check()) return true;
      } catch (error) {
        if (error instanceof AppError && error.code === 'UNINSTALL_FAILED') throw error;
      }
    }
    return false;
  }

  /** Rechaza con `AppError`. */
  private async ask(path: string, body: object): Promise<Record<string, unknown>> {
    let answer: Record<string, unknown>;
    let ok: boolean;
    try {
      const response = await this.options.request(`${SHADOWMOUNT}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        maxBytes: MAX_BYTES,
      });
      answer = asRecord(await response.json());
      ok = response.ok && answer.status === 0;
    } catch {
      throw new AppError('INSTALLER_UNAVAILABLE', t`ShadowMount+ no responde.`);
    }
    if (ok) return answer;
    const reason = text(answer.error_reason);
    const message =
      tr(REASONS[reason ?? ''] ?? '') || t`ShadowMount+ no ha podido hacerlo (${reason ?? '?'}).`;
    throw new AppError('INSTALLER_UNAVAILABLE', message);
  }
}
