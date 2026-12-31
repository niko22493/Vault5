import type { HttpRequest } from '../domain/api-client.ts';
import type { InstalledSource, InstalledTitle } from '../domain/installed.ts';
import { asRecord } from '../domain/json-file.ts';

/** API de ShadowMount+ (docs/api.md de su rama 1.7). Solo escucha dentro de la consola. */
const SHADOWMOUNT = 'http://127.0.0.1:10101/api/v1';
/** Lo más que admite `Http.request`. */
const MAX_BYTES = 4 * 1024 * 1024;
const APPS = '/user/app';
const TITLE_ID = /^(CUSA|PPSA)\d{5}$/;

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);

/**
 * Lo instalado según ShadowMount+. Sin él se miran las carpetas de la consola, que dicen qué juegos hay
 * pero no su versión.
 *
 * TODO(ps5): comprobar en una consola que la respuesta trae los campos de su documentación, y que la
 * tienda puede leer `/user/app`.
 */
export class ConsoleGames implements InstalledSource {
  private readonly request: HttpRequest;
  private readonly files: { readDir(path: string): { name: string }[] };

  constructor(request: HttpRequest, files: { readDir(path: string): { name: string }[] }) {
    this.request = request;
    this.files = files;
  }

  async list(): Promise<InstalledTitle[]> {
    try {
      const { games } = await this.ask('games', { include_size: false });
      if (!Array.isArray(games)) throw new Error('respuesta desconocida');
      return games
        .map(asRecord)
        .filter((game) => game.installed === true && TITLE_ID.test(String(game.title_id)))
        .map((game) => ({
          titleId: String(game.title_id),
          version: text(game.version),
          hasPatch: game.has_patch === true,
        }));
    } catch {
      return this.files
        .readDir(APPS)
        .filter(({ name }) => TITLE_ID.test(name))
        .map(({ name }) => ({ titleId: name, version: null, hasPatch: false }));
    }
  }

  async patchVersion(titleId: string): Promise<string | null> {
    const patch = asRecord((await this.ask('games/info', { title_id: titleId })).patch);
    return patch.installed === false ? null : text(patch.version);
  }

  private async ask(path: string, body: object): Promise<Record<string, unknown>> {
    const response = await this.request(`${SHADOWMOUNT}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      maxBytes: MAX_BYTES,
    });
    const answer = asRecord(await response.json());
    if (!response.ok || answer.status !== 0) throw new Error(`ShadowMount+: ${response.status}`);
    return answer;
  }
}
