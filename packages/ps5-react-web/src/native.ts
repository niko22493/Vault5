/** Versiones para navegador de los módulos nativos de ps5-react, con sus mismos límites. */
import { simulation } from './simulation.ts';

// --- Http ---

export interface HttpOptions {
  method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  maxBytes?: number;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  url: string;
  headers: Record<string, string>;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

const DEFAULT_MAX_BYTES = 1024 * 1024;
const HTTP_TIMEOUT_MS = 30_000;

export const Http = {
  async request(url: string, options: HttpOptions = {}): Promise<HttpResponse> {
    const { method = 'GET', headers = {}, body, maxBytes = DEFAULT_MAX_BYTES } = options;
    const response = await fetch(url, {
      method,
      headers,
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      ...(body === undefined ? {} : { body }),
    });
    const data = await response.arrayBuffer();
    if (data.byteLength > maxBytes) throw new Error(`La respuesta supera ${maxBytes} bytes`);
    const text = new TextDecoder().decode(data);
    return {
      status: response.status,
      ok: response.ok,
      url: response.url,
      headers: Object.fromEntries(response.headers),
      text: async () => text,
      json: async () => JSON.parse(text) as unknown,
    };
  },
};

// --- LocalNetwork ---

export interface BroadcastReply {
  address: string;
  port: number;
  text: string;
}

export const LocalNetwork = {
  /** Un navegador no puede enviar UDP: responden los servidores que indique la simulación. */
  async broadcast(options: {
    port: number;
    message: string;
    timeoutMs?: number;
  }): Promise<BroadcastReply[]> {
    await new Promise((resolve) => setTimeout(resolve, options.timeoutMs ?? 1500));
    return simulation.lanReplies;
  },
};

// --- FileSystem ---

const STORAGE_PREFIX = 'ps5fs:';
/** Ficheros demasiado grandes para guardarlos de verdad: solo se recuerda su tamaño. */
const virtualFiles = new Map<string, number>();
/** Descargas a medias, por destino. En la consola son ficheros `.part`. */
const partials = new Map<string, { identity: string; chunks: Uint8Array[]; received: number }>();
const partialOf = (path: string) => (path.endsWith('.part') ? path.slice(0, -5) : '');

/** Todos los ficheros que hay, sean de verdad o solo su tamaño. */
const allPaths = () => [
  ...virtualFiles.keys(),
  ...[...partials.keys()].map((path) => `${path}.part`),
  ...Object.keys(localStorage)
    .filter((key) => key.startsWith(STORAGE_PREFIX))
    .map((key) => key.slice(STORAGE_PREFIX.length)),
];
const inside = (path: string) => allPaths().filter((other) => other.startsWith(`${path}/`));

function failure(call: string, path: string, reason: string): Error {
  return new Error(`fs.${call} ${path}: ${reason}`);
}

export const FileSystem = {
  appDir: '/app0',
  dataDir: '/download0',
  tempDir: '/temp0',
  exists(path: string): boolean {
    return (
      virtualFiles.has(path) ||
      partials.has(partialOf(path)) ||
      localStorage.getItem(STORAGE_PREFIX + path) !== null ||
      inside(path).length > 0
    );
  },
  stat(path: string): { name: string; size: number; isDirectory: boolean } | null {
    if (!FileSystem.exists(path)) return null;
    const size =
      virtualFiles.get(path) ??
      partials.get(partialOf(path))?.received ??
      localStorage.getItem(STORAGE_PREFIX + path)?.length;
    const name = path.slice(path.lastIndexOf('/') + 1);
    return { name, size: size ?? 0, isDirectory: size === undefined };
  },
  rename(from: string, to: string): void {
    if (!FileSystem.exists(from)) throw failure('rename', from, 'No such file or directory');
    for (const path of [from, ...inside(from)]) {
      const target = to + path.slice(from.length);
      const size = virtualFiles.get(path);
      const text = localStorage.getItem(STORAGE_PREFIX + path);
      if (size !== undefined) virtualFiles.set(target, size);
      if (text !== null) localStorage.setItem(STORAGE_PREFIX + target, text);
      virtualFiles.delete(path);
      localStorage.removeItem(STORAGE_PREFIX + path);
    }
  },
  async removeAsync(path: string, _options?: { background?: boolean }): Promise<void> {
    for (const item of inside(path)) FileSystem.remove(item);
    if (FileSystem.exists(path)) FileSystem.remove(path);
  },
  readFile(path: string): string {
    const text = localStorage.getItem(STORAGE_PREFIX + path);
    if (text === null) throw failure('readFile', path, 'No such file or directory');
    return text;
  },
  writeFile(path: string, text: string, _options?: { sync?: boolean }): void {
    localStorage.setItem(STORAGE_PREFIX + path, text);
  },
  mkdir(_path: string, _options?: { recursive?: boolean }): void {
    // Las carpetas no existen en este sistema simulado.
  },
  remove(path: string): void {
    if (!FileSystem.exists(path)) throw failure('remove', path, 'No such file or directory');
    virtualFiles.delete(path);
    partials.delete(partialOf(path));
    localStorage.removeItem(STORAGE_PREFIX + path);
  },
  readDir(path: string): { name: string }[] {
    throw failure('readDir', path, 'No such file or directory');
  },
  chmod(_path: string, _mode: number): void {
    // Sin permisos en el navegador.
  },
  mounts(): { device: string; path: string; type: string }[] {
    const disk = (path: string) => ({ device: `/dev${path}`, path, type: 'exfatfs' });
    return [disk('/system'), ...(simulation.usbFreeBytes === null ? [] : [disk('/mnt/usb0')])];
  },
  diskUsage(path: string): { total: number; free: number } {
    if (!path.startsWith('/mnt/usb0')) return { total: 825e9, free: simulation.freeBytes };
    if (simulation.usbFreeBytes === null) {
      throw failure('diskUsage', path, 'No such file or directory');
    }
    return { total: 2e12, free: simulation.usbFreeBytes };
  },
};

// --- Downloads ---

export type DownloadState =
  'queued' | 'connecting' | 'downloading' | 'verifying' | 'completed' | 'failed' | 'cancelled';

export interface DownloadSnapshot {
  id: string;
  destination: string;
  state: DownloadState;
  received: number;
  total: number | null;
  bytesPerSecond: number;
  /** Código HTTP de la última respuesta. */
  status: number | null;
  error: string | null;
}

export interface DownloadOptions {
  url: string;
  destination: string;
  headers?: Record<string, string>;
  sha256?: string;
  expectedBytes?: number;
  resume?: boolean;
  recoverCompleted?: boolean;
  rejectHtml?: boolean;
}

export interface DownloadTask {
  id: string;
  snapshot: DownloadSnapshot;
  subscribe(listener: (snapshot: DownloadSnapshot) => void): () => void;
  cancel(): void;
  done: Promise<DownloadSnapshot>;
}

const SAMPLE_MS = 250;
/** Por encima de esto el navegador no guarda el contenido, así que tampoco comprueba el hash. */
const MAX_KEPT_BYTES = 512 * 1024 * 1024;

/** Bytes por segundo entre todas las descargas, o 0 sin límite. */
let rateLimit = 0;

let downloadTail: Promise<unknown> = Promise.resolve();
let nextId = 1;

async function sha256(chunks: Uint8Array[]): Promise<string> {
  const data = await new Blob(chunks as BlobPart[]).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const Downloads = {
  setRateLimit(bytesPerSecond: number): void {
    rateLimit = bytesPerSecond;
  },
  enqueue(options: DownloadOptions): DownloadTask {
    const { url, destination, headers = {}, expectedBytes } = options;
    const controller = new AbortController();
    const listeners = new Set<(snapshot: DownloadSnapshot) => void>();
    const task = {
      id: String(nextId++),
      snapshot: {
        id: '',
        destination,
        state: 'queued',
        received: 0,
        total: expectedBytes ?? null,
        bytesPerSecond: 0,
        status: null,
        error: null,
      } as DownloadSnapshot,
    };
    task.snapshot.id = task.id;
    const update = (changes: Partial<DownloadSnapshot>) => {
      task.snapshot = { ...task.snapshot, ...changes };
      for (const listener of listeners) listener(task.snapshot);
    };

    const run = async (): Promise<DownloadSnapshot> => {
      controller.signal.throwIfAborted();
      if (options.recoverCompleted && virtualFiles.get(destination) === expectedBytes) {
        update({ state: 'completed', received: expectedBytes ?? 0 });
        return task.snapshot;
      }
      if (FileSystem.exists(destination)) throw new Error('El destino ya existe');

      const identity = `${options.sha256}|${expectedBytes}`;
      let partial = partials.get(destination);
      if (!partial || !options.resume || partial.identity !== identity) {
        partial = { identity, chunks: [], received: 0 };
        partials.set(destination, partial);
      }
      update({ state: 'connecting', received: partial.received });
      const response = await fetch(url, {
        headers: { ...headers, range: `bytes=${partial.received}-` },
        signal: controller.signal,
      });
      update({ status: response.status });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      if (response.status !== 206) {
        partial.chunks = [];
        partial.received = 0;
      }

      let sampledAt = performance.now();
      let sampledBytes = partial.received;
      for await (const chunk of response.body) {
        if (rateLimit > 0) {
          await new Promise((resolve) => setTimeout(resolve, (chunk.length / rateLimit) * 1000));
          controller.signal.throwIfAborted();
        }
        partial.received += chunk.length;
        if (partial.received <= MAX_KEPT_BYTES) partial.chunks.push(chunk);
        else partial.chunks = [];
        const elapsed = performance.now() - sampledAt;
        if (elapsed < SAMPLE_MS) continue;
        update({
          state: 'downloading',
          received: partial.received,
          bytesPerSecond: ((partial.received - sampledBytes) / elapsed) * 1000,
        });
        sampledAt = performance.now();
        sampledBytes = partial.received;
      }
      const { received, chunks } = partial;
      if (expectedBytes !== undefined && received !== expectedBytes) {
        throw new Error('La conexión se cerró antes de terminar');
      }
      update({ state: 'verifying', received, bytesPerSecond: 0 });
      if (options.sha256 && received <= MAX_KEPT_BYTES) {
        const actual = await sha256(chunks);
        if (actual !== options.sha256) {
          partials.delete(destination);
          throw new Error('SHA-256 mismatch');
        }
      }
      partials.delete(destination);
      virtualFiles.set(destination, received);
      update({ state: 'completed' });
      return task.snapshot;
    };

    const done = downloadTail.then(run).catch((error: unknown) => {
      if (controller.signal.aborted) {
        // Como en la consola, lo descargado se queda para poder continuar.
        update({ state: 'cancelled', bytesPerSecond: 0 });
        throw Object.assign(new Error('Cancelada'), { name: 'AbortError' });
      }
      const message = error instanceof Error ? error.message : String(error);
      update({ state: 'failed', bytesPerSecond: 0, error: message });
      throw error;
    });
    downloadTail = done.catch(() => undefined);

    return {
      id: task.id,
      get snapshot() {
        return task.snapshot;
      },
      subscribe(listener) {
        listeners.add(listener);
        listener(task.snapshot);
        return () => listeners.delete(listener);
      },
      cancel: () => controller.abort(),
      done,
    };
  },
};

// --- Packages ---

export interface PackageSnapshot {
  status: 'transferring' | 'promoting' | 'playable' | 'completed';
  written: number;
  total: number;
  contentId: string | null;
}

export interface PackageTask {
  subscribe(listener: (snapshot: PackageSnapshot) => void): () => void;
  cancel(): void;
  done: Promise<PackageSnapshot>;
}

export const Packages = {
  /** Igual que la preview nativa: siempre falla. La tienda usa aquí su instalador simulado. */
  install(_options: { path: string; name: string }): PackageTask {
    const done = Promise.reject<PackageSnapshot>(
      new Error('La preview no puede instalar paquetes (127.0.0.1:9021)'),
    );
    done.catch(() => undefined);
    return { subscribe: () => () => undefined, cancel: () => undefined, done };
  },
};

// --- Sonido, mando e idioma ---

/** Una voz por sonido: si todavía suena, no se vuelve a lanzar. */
const voices = new Map<string, HTMLAudioElement>();

export const Sound = {
  play(name: string, { volume = 1 }: { volume?: number; pan?: number } = {}): boolean {
    const voice = voices.get(name) ?? new Audio(name);
    voices.set(name, voice);
    if (!voice.paused) return false;
    voice.volume = volume;
    // El navegador no deja sonar nada hasta que se pulsa algo en la página.
    voice.play().catch(() => undefined);
    return true;
  },
};

export const Controller = {
  vibrate(strength = 1, ms = 200): void {
    const pad = navigator.getGamepads().find((candidate) => candidate?.connected);
    const effect = { duration: ms, strongMagnitude: 0, weakMagnitude: strength };
    pad?.vibrationActuator?.playEffect('dual-rumble', effect).catch(() => undefined);
  },
};

export const DeviceInfo = {
  /** Solo lo que usa la tienda. */
  get: (): { language: string | null; model: string | null; firmware: string | null } => ({
    language: navigator.language,
    model: 'CFI-2016A',
    firmware: '14.230.001',
  }),
};

// --- Notifications y Power ---

export const Notifications = {
  show(message: string, subMessage = ''): boolean {
    simulation.onNotification?.(message, subMessage);
    return true;
  },
};

export const Power = {
  keepAwake(enabled: boolean): void {
    simulation.onKeepAwake?.(enabled);
  },
};

// --- Payloads y BackHandler ---

export interface PayloadResult {
  ok: boolean;
  answer?: string;
  error?: string;
}

export const Payloads = {
  /** En el navegador no hay ningún cargador de payloads. */
  send(
    _path: string,
    _options?: { port?: 9020 | 9021; request?: string; answer?: boolean },
  ): PayloadResult {
    return { ok: false, error: 'La preview no tiene cargador de payloads (127.0.0.1:9021)' };
  },
};

export const BackHandler = {
  exitApp(_options?: { relaunch?: boolean }): boolean {
    return false;
  },
};

// --- Keyboard ---

export interface KeyboardOptions {
  title?: string;
  text?: string;
  placeholder?: string;
  maxLength?: number;
  type?: 'default' | 'basic' | 'url' | 'mail' | 'number';
  enter?: 'default' | 'send' | 'search' | 'go';
}

export interface KeyboardResult {
  status: 'done' | 'cancelled' | 'aborted';
  text: string;
}

let keyboardOpen = false;

export const Keyboard = {
  available: true,
  get isOpen(): boolean {
    return keyboardOpen;
  },
  async open(options: KeyboardOptions = {}): Promise<KeyboardResult> {
    // Como en la consola: abrir un segundo teclado es un error de programación.
    if (keyboardOpen) throw new Error('Ya hay un teclado abierto');
    if (!simulation.keyboard) return { status: 'aborted', text: '' };
    keyboardOpen = true;
    try {
      return await simulation.keyboard(options);
    } finally {
      keyboardOpen = false;
    }
  },
};
