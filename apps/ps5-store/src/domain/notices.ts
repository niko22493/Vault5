/** Los avisos propios de la tienda: los que se ven al momento y los últimos que hubo. */
import { t } from '../i18n/index.ts';
import { asRecord, JsonFile, type TextFiles } from './json-file.ts';

const KINDS = [
  'installed',
  'removed',
  'failed',
  /** Algo que empieza sin haberlo pedido con el mando. */
  'download',
  /** Hay una versión más nueva de algo instalado. */
  'update',
  /** Juegos nuevos en el servidor. */
  'new',
  'space',
  'offline',
  'online',
] as const;
export type NoticeKind = (typeof KINDS)[number];

export interface NoticeInput {
  kind: NoticeKind;
  /** De qué trata: casi siempre, el nombre del juego. */
  title: string;
  text: string;
  /** Para enseñar su carátula. Basta con uno de los dos. */
  gameId?: string | null;
  titleId?: string | null;
  /** Uno nuevo con la misma clave sustituye al anterior, que ya no dice nada. */
  key?: string;
}

export interface StoreNotice {
  id: number;
  kind: NoticeKind;
  title: string;
  text: string;
  gameId: string | null;
  titleId: string | null;
  key: string | null;
  /** Milisegundos desde 1970. */
  at: number;
}

export interface NoticesState {
  /** El que está en pantalla. */
  toast: StoreNotice | null;
  /** Se está yendo. */
  leaving: boolean;
  /** Del más nuevo al más antiguo. */
  recent: readonly StoreNotice[];
  /** Cuántos han llegado desde la última vez que se abrió la lista. */
  unseen: number;
}

/** Lo que tarda en irse. */
export const LEAVE_MS = 260;
const SHOWN_MS = 5000;
/** Un fallo trae su motivo, y leerlo lleva más tiempo. */
const TROUBLE_MS = 9000;
const MAX_RECENT = 40;

const TROUBLE: readonly NoticeKind[] = ['failed', 'space', 'offline'];

/** Cuenta algo que ha ido mal o que puede acabar mal. */
export const isTrouble = ({ kind }: { kind: NoticeKind }): boolean => TROUBLE.includes(kind);

/** Título cuando hay varios seguidos de la misma clase. Los demás se muestran uno a uno. */
function groupTitle(kind: NoticeKind, count: number): string | null {
  if (kind === 'installed') return t`${count} instalaciones terminadas`;
  if (kind === 'removed') return t`${count} juegos desinstalados`;
  return kind === 'failed' ? t`${count} fallos` : null;
}

interface Saved {
  recent: StoreNotice[];
  unseen: number;
}

function parse(value: unknown): Saved {
  const { recent, unseen } = asRecord(value);
  const notices = (Array.isArray(recent) ? (recent as StoreNotice[]) : []).filter(
    (notice) =>
      KINDS.includes(notice?.kind) &&
      [notice.id, notice.at].every((field) => typeof field === 'number') &&
      [notice.title, notice.text].every((field) => typeof field === 'string'),
  );
  return {
    recent: notices.slice(0, MAX_RECENT),
    unseen: typeof unseen === 'number' ? Math.min(unseen, notices.length) : 0,
  };
}

/** Enseña los avisos de uno en uno y guarda los últimos. No depende de React ni de la consola. */
export class Notices {
  private readonly file: JsonFile<Saved>;
  private readonly delay: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private current: NoticesState;
  private waiting: StoreNotice[] = [];
  private lastId: number;
  private started = false;
  private showing = false;

  constructor(files: TextFiles, delay: (ms: number) => Promise<void>, now = Date.now) {
    this.file = new JsonFile(files, 'notices.json', parse);
    this.delay = delay;
    this.now = now;
    const saved = this.file.load();
    this.current = { toast: null, leaving: false, ...saved };
    this.lastId = Math.max(0, ...saved.recent.map(({ id }) => id));
  }

  get state(): NoticesState {
    return this.current;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Hasta entonces esperan: la pantalla de inicio los taparía. */
  start(): void {
    this.started = true;
    void this.show();
  }

  readonly add = ({ gameId, titleId, key, ...input }: NoticeInput): void => {
    this.lastId += 1;
    const notice: StoreNotice = {
      ...input,
      id: this.lastId,
      gameId: gameId ?? null,
      titleId: titleId ?? null,
      key: key ?? null,
      at: this.now(),
    };
    const others = (list: readonly StoreNotice[]) =>
      notice.key === null ? list : list.filter((item) => item.key !== notice.key);
    this.waiting = [...others(this.waiting), notice];
    const recent = [notice, ...others(this.current.recent)].slice(0, MAX_RECENT);
    this.change({ recent, unseen: Math.min(this.current.unseen + 1, recent.length) });
    this.save();
    void this.show();
  };

  /** Se ha abierto la lista. */
  markSeen(): void {
    if (this.current.unseen === 0) return;
    this.change({ unseen: 0 });
    this.save();
  }

  clear(): void {
    this.change({ recent: [], unseen: 0 });
    this.save();
  }

  private async show(): Promise<void> {
    if (!this.started || this.showing) return;
    this.showing = true;
    for (let next = this.take(); next !== null; next = this.take()) {
      this.change({ toast: next, leaving: false });
      await this.delay(isTrouble(next) ? TROUBLE_MS : SHOWN_MS);
      this.change({ leaving: true });
      await this.delay(LEAVE_MS);
    }
    this.change({ toast: null, leaving: false });
    this.showing = false;
  }

  /** El siguiente, junto con los de su clase que se hayan acumulado mientras se veía otro. */
  private take(): StoreNotice | null {
    const [first] = this.waiting;
    if (!first) return null;
    const same = this.waiting.filter(({ kind }) => kind === first.kind);
    const title = same.length > 1 ? groupTitle(first.kind, same.length) : null;
    const taken = title === null ? [first] : same;
    this.waiting = this.waiting.filter((notice) => !taken.includes(notice));
    return title === null
      ? first
      : { ...first, title, text: same.map((notice) => notice.title).join(', ') };
  }

  private change(changes: Partial<NoticesState>): void {
    this.current = { ...this.current, ...changes };
    for (const listener of this.listeners) listener();
  }

  private save(): void {
    const { recent, unseen } = this.current;
    try {
      this.file.save({ recent: [...recent], unseen });
    } catch {
      console.error('No se pudieron guardar los avisos');
    }
  }
}
