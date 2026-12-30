import { toAppError, type AppError } from './errors.ts';

export interface LoaderState<T> {
  data: T | null;
  error: AppError | null;
}

/** Dato remoto que se vuelve a pedir sin borrar de la pantalla el que ya se tenía. */
export class Loader<T> {
  private readonly read: () => Promise<T>;
  private readonly listeners = new Set<() => void>();
  private loading: Promise<void> | null = null;
  private current: LoaderState<T> = { data: null, error: null };

  constructor(read: () => Promise<T>) {
    this.read = read;
  }

  get state(): LoaderState<T> {
    return this.current;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  reload(): Promise<void> {
    this.loading ??= this.load().finally(() => (this.loading = null));
    return this.loading;
  }

  private async load(): Promise<void> {
    if (this.current.error) this.update({ data: this.current.data, error: null });
    try {
      this.update({ data: await this.read(), error: null });
    } catch (error) {
      this.update({ data: this.current.data, error: toAppError(error) });
    }
  }

  private update(state: LoaderState<T>): void {
    this.current = state;
    for (const listener of this.listeners) listener();
  }
}
