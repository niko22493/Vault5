import { setTimeout as sleep } from 'node:timers/promises';
import type { SecretBox } from './crypto.ts';
import { ApiError } from './errors.ts';
import { defaultLanguage, inLanguage, t } from './i18n.ts';
import { assertAllowedTarget } from './providers/http.ts';
import type { Store } from './store.ts';

export const NOTICE_FORMATS = ['ntfy', 'discord', 'json'] as const;
export type NoticeFormat = (typeof NOTICE_FORMATS)[number];
export const NOTICE_EVENTS = ['game', 'installed', 'failed'] as const;
export type NoticeEvent = (typeof NOTICE_EVENTS)[number];

export interface NoticeSettings {
  /** null si no se avisa. Suele llevar una clave, así que no sale de la API. */
  url: string | null;
  format: NoticeFormat;
  events: NoticeEvent[];
}

interface Notice {
  title: string;
  message: string;
}

const SETTING = 'notifications';
const NOBODY: NoticeSettings = { url: null, format: 'ntfy', events: [...NOTICE_EVENTS] };
const TIMEOUT_MS = 10_000;
const RETRIES_MS = [5_000, 60_000];
const MAX_TITLES = 10;
/** El límite de Discord para un mensaje. */
const MAX_LENGTH = 2000;

/** Dirección y cuerpo que espera cada servicio. */
export function noticeRequest(
  settings: { url: string; format: NoticeFormat },
  event: NoticeEvent | 'test',
  { title, message }: Notice,
): { url: string; body: Record<string, unknown> } {
  const { url, format } = settings;
  if (format === 'json') return { url, body: { event, title, message } };
  if (format === 'discord') {
    const content = `**${title}**\n${message}`.slice(0, MAX_LENGTH);
    // Un título del catálogo no debe poder mencionar a nadie.
    return { url, body: { content, allowed_mentions: { parse: [] } } };
  }
  // ntfy recibe el JSON en su raíz, con el tema dentro.
  const target = new URL(url);
  const topic = decodeURIComponent(target.pathname.replace(/^\/|\/$/g, ''));
  target.pathname = '/';
  return { url: target.href, body: { topic, title, message } };
}

/** Avisa a un servicio externo, que los lleva al móvil. Se envían de uno en uno y sin esperar. */
export class Notifier {
  private readonly store: Store;
  private readonly box: SecretBox;
  private readonly retries: number[];
  private readonly closing = new AbortController();
  private tail: Promise<void> = Promise.resolve();
  /** Por qué no salió el último aviso, para contarlo en el panel. */
  failure: string | null = null;

  constructor(store: Store, box: SecretBox, retries = RETRIES_MS) {
    this.store = store;
    this.box = box;
    this.retries = retries;
  }

  get settings(): NoticeSettings {
    const saved = this.store.settings.get(SETTING);
    if (saved === null) return NOBODY;
    try {
      return JSON.parse(this.box.decrypt(saved)) as NoticeSettings;
    } catch {
      // Ha cambiado VAULT5_SECRET_KEY: hay que volver a escribir la dirección.
      return NOBODY;
    }
  }

  set settings(value: NoticeSettings) {
    this.store.settings.set(SETTING, this.box.encrypt(JSON.stringify(value)));
    this.failure = null;
  }

  newGames(titles: string[]): void {
    if (titles.length === 0) return;
    this.notify('game', () => {
      const rest = titles.length - MAX_TITLES;
      const list = titles.slice(0, MAX_TITLES).join(', ');
      return {
        title: titles.length === 1 ? t`Juego nuevo` : t`${titles.length} juegos nuevos`,
        message: rest > 0 ? t`${list} y ${rest} más` : list,
      };
    });
  }

  installed(title: string, device: string): void {
    this.notify('installed', () => ({
      title: t`Instalación terminada`,
      message: t`${title}, en ${device}`,
    }));
  }

  failed(title: string, device: string, reason: string): void {
    this.notify('failed', () => ({
      title: t`Instalación fallida`,
      message: `${t`${title}, en ${device}`}. ${reason}`,
    }));
  }

  /** Envía uno ahora y dice por qué falla. */
  async test(): Promise<void> {
    const notice = { title: 'Vault5', message: t`Los avisos funcionan.` };
    try {
      await this.send('test', notice);
    } catch (error) {
      throw new ApiError(502, 'NOTICE_FAILED', reasonOf(error), error);
    }
  }

  /** Lo pendiente. Las pruebas esperan a que termine. */
  get idle(): Promise<void> {
    return this.tail;
  }

  async close(): Promise<void> {
    this.closing.abort();
    await this.tail;
  }

  private notify(event: NoticeEvent, build: () => Notice): void {
    const { url, events } = this.settings;
    if (url === null || !events.includes(event)) return;
    this.tail = this.tail.then(() =>
      inLanguage(defaultLanguage(), () => this.deliver(event, build())),
    );
  }

  private async deliver(event: NoticeEvent, notice: Notice): Promise<void> {
    for (const wait of [...this.retries, null]) {
      if (this.closing.signal.aborted) return;
      try {
        await this.send(event, notice);
        this.failure = null;
        return;
      } catch (error) {
        this.failure = reasonOf(error);
      }
      if (wait !== null) {
        await sleep(wait, undefined, { signal: this.closing.signal }).catch(() => undefined);
      }
    }
  }

  private async send(event: NoticeEvent | 'test', notice: Notice): Promise<void> {
    const { url, format } = this.settings;
    if (url === null) {
      throw new ApiError(409, 'NO_NOTICES', t`Escribe antes la dirección a la que avisar.`);
    }
    const request = noticeRequest({ url, format }, event, notice);
    await assertAllowedTarget(new URL(request.url));
    const response = await fetch(request.url, {
      method: 'POST',
      // Una redirección podría llevar a una dirección que no se admite.
      redirect: 'manual',
      signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(TIMEOUT_MS)]),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request.body),
    });
    await response.body?.cancel();
    if (!response.ok) {
      const { status } = response;
      throw new ApiError(502, 'NOTICE_FAILED', t`El servicio de avisos respondió HTTP ${status}.`);
    }
  }
}

/** Sin la dirección, que puede llevar una clave. */
function reasonOf(error: unknown): string {
  if (error instanceof ApiError || (error instanceof Error && error.name === 'SourceError')) {
    return error.message;
  }
  return t`No se pudo conectar con el servicio de avisos.`;
}
