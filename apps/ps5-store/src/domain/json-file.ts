/** Parte del `FileSystem` de ps5-react que usa la tienda. */
export interface TextFiles {
  dataDir: string;
  exists(path: string): boolean;
  readFile(path: string): string;
  writeFile(path: string, text: string, options?: { sync?: boolean }): void;
  mkdir(path: string, options?: { recursive?: boolean }): void;
  remove(path: string): void;
  chmod(path: string, mode: number): void;
}

/**
 * Documento JSON en el almacenamiento de la aplicación. Un fichero ausente o
 * dañado (por ejemplo, por un corte de luz) equivale a no tener datos: la tienda
 * debe poder arrancar siempre.
 */
export class JsonFile<T> {
  private readonly files: TextFiles;
  private readonly name: string;
  private readonly parse: (value: unknown) => T;
  private readonly isPrivate: boolean;

  constructor(
    files: TextFiles,
    name: string,
    parse: (value: unknown) => T,
    options: { isPrivate?: boolean } = {},
  ) {
    this.files = files;
    this.name = name;
    this.parse = parse;
    this.isPrivate = options.isPrivate ?? false;
  }

  private get path(): string {
    return `${this.files.dataDir}/vault5/${this.name}`;
  }

  load(): T {
    try {
      if (this.files.exists(this.path)) {
        return this.parse(JSON.parse(this.files.readFile(this.path)));
      }
    } catch {
      console.error(`${this.name} está dañado y se ignora`);
    }
    return this.parse(null);
  }

  save(value: T): void {
    try {
      this.files.mkdir(`${this.files.dataDir}/vault5`, { recursive: true });
    } catch {
      // Ya existe. Si el problema es otro, fallará la escritura.
    }
    this.files.writeFile(this.path, JSON.stringify(value), { sync: true });
    if (!this.isPrivate) return;
    try {
      this.files.chmod(this.path, 0o600);
    } catch {
      // El espacio de datos de la aplicación ya está aislado de los demás títulos.
    }
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
