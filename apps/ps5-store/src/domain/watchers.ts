/** Lo que cambia sin que nadie lo pida con el mando y merece un aviso. */
import { t } from '../i18n/index.ts';
import type { ApiClient } from './api-client.ts';
import { NO_FILTERS } from './catalog.ts';
import { LOW_SPACE_BYTES, type Disk } from './disks.ts';
import { formatBytes } from './format.ts';
import { asRecord, JsonFile, type TextFiles } from './json-file.ts';
import type { NoticeInput } from './notices.ts';

type Announce = (notice: NoticeInput) => void;
/** Fecha del último juego que se conocía de cada servidor. */
type Marks = Record<string, string>;

/** Los títulos que caben en un aviso. */
const NAMED = 3;

const parse = (value: unknown): Marks =>
  Object.fromEntries(
    Object.entries(asRecord(value)).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );

/** Avisa de los juegos que han entrado en el servidor desde la última vez que se miró. */
export class NewGames {
  private readonly file: JsonFile<Marks>;
  private readonly announce: Announce;
  private marks: Marks;

  constructor(files: TextFiles, announce: Announce) {
    this.file = new JsonFile(files, 'new-games.json', parse);
    this.announce = announce;
    this.marks = this.file.load();
  }

  /** La primera vez que se usa un servidor solo toma nota: todo es nuevo. */
  async check(profileId: string, client: Pick<ApiClient, 'games'>): Promise<void> {
    try {
      const { items, total } = await client.games({ ...NO_FILTERS, sort: 'recent', page: 1 });
      const mark = this.marks[profileId];
      const newest = items[0]?.addedAt ?? '';
      if (mark !== undefined && newest <= mark) return;
      this.marks = { ...this.marks, [profileId]: newest };
      this.file.save(this.marks);
      if (mark === undefined) return;
      const games = items.filter(({ addedAt }) => addedAt > mark);
      const [first] = games;
      if (!first) return;
      if (games.length === 1) {
        const { id: gameId, titleId, title } = first;
        this.announce({ kind: 'new', title, text: t`Nuevo en el servidor`, gameId, titleId });
        return;
      }
      // Si toda la página es nueva, puede haber más en las siguientes.
      const count = `${games.length}${games.length === items.length && total > items.length ? '+' : ''}`;
      this.announce({
        kind: 'new',
        title: t`${count} juegos nuevos en el servidor`,
        text: games
          .slice(0, NAMED)
          .map(({ title }) => title)
          .join(', '),
        gameId: first.id,
      });
    } catch {
      // Sin red, o sin sitio para guardarlo: se vuelve a mirar más tarde.
    }
  }
}

/** Avisa una vez de cada disco que se queda sin sitio, hasta que vuelva a tenerlo. */
export class SpaceWatch {
  private readonly disks: () => Disk[];
  private readonly announce: Announce;
  private readonly low = new Set<string>();

  constructor(disks: () => Disk[], announce: Announce) {
    this.disks = disks;
    this.announce = announce;
  }

  check(): void {
    for (const { root, label, free } of this.disks()) {
      if (free >= LOW_SPACE_BYTES) this.low.delete(root);
      else if (!this.low.has(root)) {
        this.low.add(root);
        this.announce({
          kind: 'space',
          title: t`Queda poco espacio`,
          text: t`${label}: ${formatBytes(free)} libres`,
          key: `space:${root}`,
        });
      }
    }
  }
}
