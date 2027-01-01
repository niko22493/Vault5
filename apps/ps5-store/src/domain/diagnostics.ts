import { compareVersions, type ConsoleCheck } from '@vault5/contracts';
import { checkServer, type ApiClient, type HttpRequest } from './api-client.ts';
import type { Disk } from './disks.ts';
import { toAppError } from './errors.ts';
import { formatBytes, plural } from './format.ts';
import type { InstalledGames } from './installed.ts';
import type { TextFiles } from './json-file.ts';
import { t } from '../i18n/index.ts';

const LOW_SPACE_BYTES = 20_000_000_000;

export interface DiagnosticsDependencies {
  /** La de la tienda. */
  version: string;
  model: string | null;
  firmware: string | null;
  request: HttpRequest;
  files: TextFiles;
  disks(): Disk[];
  installed: InstalledGames;
  /** Si el cargador de payloads responde. */
  loader(): boolean;
  /** Versión de ShadowMount+. Rechaza si no está. */
  mounter(): Promise<string>;
  delay(ms: number): Promise<void>;
}

type Result = Omit<ConsoleCheck, 'label'>;
const ok = (detail: string): Result => ({ state: 'ok', detail });
const warning = (detail: string): Result => ({ state: 'warning', detail });
const failure = (detail: string): Result => ({ state: 'error', detail });

/** Comprueba de una vez todo lo que necesita la tienda. Cada resultado dice qué hacer si algo falla. */
export class Diagnostics {
  private readonly deps: DiagnosticsDependencies;

  constructor(deps: DiagnosticsDependencies) {
    this.deps = deps;
  }

  /** `onCheck` recibe cada resultado en cuanto se sabe. */
  async run(
    client: ApiClient | null,
    onCheck: (check: ConsoleCheck) => void,
  ): Promise<ConsoleCheck[]> {
    const checks: ConsoleCheck[] = [];
    const steps: [string, () => Result | Promise<Result>][] = [
      [t`Consola`, () => this.console()],
      [t`Servidor`, () => this.server(client)],
      [t`Cargador de payloads`, () => this.loader()],
      ['ShadowMount+', () => this.mounter()],
      ...this.disks(),
      [t`Juegos instalados`, () => this.games()],
    ];
    for (const [label, work] of steps) {
      // Algunas detienen la pantalla un momento: así antes se dibuja lo anterior.
      await this.deps.delay(50);
      let result: Result;
      try {
        result = await work();
      } catch (error) {
        result = failure(toAppError(error).message);
      }
      const check = { label, ...result };
      checks.push(check);
      onCheck(check);
    }
    return checks;
  }

  private console(): Result {
    const { model, firmware, version } = this.deps;
    if (firmware === null) return warning(t`La consola no dice qué firmware tiene.`);
    const facts = [model, t`firmware ${firmware}`, `Vault5 ${version}`].filter(Boolean);
    return ok(facts.join(', '));
  }

  private async server(client: ApiClient | null): Promise<Result> {
    if (!client) return warning(t`No hay ningún servidor en uso. Elige uno en Servidores.`);
    const start = Date.now();
    const health = await checkServer(this.deps.request, client.baseUrl);
    const elapsed = Date.now() - start;
    // Comprueba además que el acceso de esta consola sigue sirviendo.
    await client.genres();
    if (compareVersions(health.version, this.deps.version) < 0) {
      return warning(
        t`${health.name} tiene la versión ${health.version}, anterior a esta tienda. Actualízalo para usarlo todo.`,
      );
    }
    return ok(t`${health.name}, versión ${health.version}. Responde en ${elapsed} ms.`);
  }

  private loader(): Result {
    return this.deps.loader()
      ? ok(t`Responde y ejecuta los programas de la tienda.`)
      : failure(
          t`No responde. Sin él no se pueden instalar ni abrir juegos, ni actualizar la tienda. Inícialo y repite la prueba.`,
        );
  }

  private async mounter(): Promise<Result> {
    try {
      return ok(t`Versión ${await this.deps.mounter()}`);
    } catch {
      return warning(
        t`No responde. Sin él no se pueden montar imágenes y carpetas, ni desinstalar juegos.`,
      );
    }
  }

  private disks(): [string, () => Result][] {
    const disks = this.deps.disks();
    if (disks.length === 0) {
      return [[t`Discos`, () => failure(t`La consola no informa de su espacio.`)]];
    }
    return disks.map((disk) => [disk.label, () => this.disk(disk)]);
  }

  private disk({ root, total, free }: Disk): Result {
    const space = t`${formatBytes(free)} libres de ${formatBytes(total)}`;
    if (!this.canWrite(`${root}/vault5`)) {
      return failure(
        t`${space}. No se puede escribir: comprueba que el exploit está activo y que el disco no es de solo lectura.`,
      );
    }
    return free < LOW_SPACE_BYTES ? warning(t`${space}. Queda poco espacio.`) : ok(`${space}.`);
  }

  private canWrite(folder: string): boolean {
    const { files } = this.deps;
    const path = `${folder}/prueba.txt`;
    try {
      try {
        files.mkdir(folder, { recursive: true });
      } catch {
        // Ya existe. Si es otra cosa, fallará la escritura.
      }
      files.writeFile(path, 'vault5');
      const written = files.readFile(path) === 'vault5';
      files.remove(path);
      return written;
    } catch {
      return false;
    }
  }

  private async games(): Promise<Result> {
    const { installed } = this.deps;
    await installed.refresh();
    if (!installed.known) {
      return warning(t`No se puede saber qué hay instalado. Hace falta ShadowMount+ en marcha.`);
    }
    const { titles, updates } = installed.state;
    const count = plural(titles.size, t`juego`, t`juegos`);
    return ok(updates.size === 0 ? `${count}.` : t`${count}, ${updates.size} con actualización.`);
  }
}
