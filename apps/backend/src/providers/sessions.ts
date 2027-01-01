import type { SourceError, SourceErrorCode } from './types.ts';

export interface SessionProtocol<S> {
  connect(): Promise<S>;
  close(session: S): unknown;
  /** Falso si se sabe que la conexión se ha perdido. */
  alive?(session: S): boolean;
  translate(error: unknown): SourceError;
}

/** El servidor ha contestado que no: la conexión sigue sirviendo y repetirlo daría lo mismo. */
const ANSWERED: readonly SourceErrorCode[] = ['NOT_FOUND', 'INVALID_PATH'];

/**
 * Conexiones de un origen. Lo normal es abrir una para cada operación y cerrarla al terminar; mientras
 * alguien las retiene con `hold`, como un escaneo, se reutilizan. Cada una la usa solo uno a la vez.
 */
export class Sessions<S> {
  private readonly protocol: SessionProtocol<S>;
  private readonly idle: S[] = [];
  private holders = 0;

  constructor(protocol: SessionProtocol<S>) {
    this.protocol = protocol;
  }

  /** Conserva las conexiones hasta que se llame a lo que devuelve. */
  hold(): () => Promise<void> {
    this.holders += 1;
    let held = true;
    return async () => {
      if (!held) return;
      held = false;
      this.holders -= 1;
      if (this.holders === 0) await this.closeIdle();
    };
  }

  /** Quien la toma la devuelve con `give` si ha terminado bien o la cierra con `drop`. */
  async take(): Promise<S> {
    return this.reuse() ?? this.connect();
  }

  async give(session: S): Promise<void> {
    if (this.holders > 0 && this.protocol.alive?.(session) !== false) this.idle.push(session);
    else await this.drop(session);
  }

  async drop(session: S): Promise<void> {
    await this.protocol.close(session);
  }

  /**
   * Hace algo que se puede repetir. Una conexión guardada pudo cortarse sin avisar, así que si falla se
   * intenta otra vez con una nueva. Con `keep`, la conexión queda en manos de quien llama.
   */
  async run<T>(work: (session: S) => Promise<T>, keep = false): Promise<T> {
    const reused = this.reuse();
    if (reused !== null) {
      try {
        return await this.attempt(reused, work, keep);
      } catch (error) {
        if (ANSWERED.includes((error as SourceError).code)) throw error;
        // Las demás llevan paradas al menos el mismo tiempo.
        await this.closeIdle();
      }
    }
    return this.attempt(await this.connect(), work, keep);
  }

  private async attempt<T>(
    session: S,
    work: (session: S) => Promise<T>,
    keep: boolean,
  ): Promise<T> {
    let result: T;
    try {
      result = await work(session);
    } catch (cause) {
      const error = this.protocol.translate(cause);
      await (ANSWERED.includes(error.code) ? this.give(session) : this.drop(session));
      throw error;
    }
    if (!keep) await this.give(session);
    return result;
  }

  private async connect(): Promise<S> {
    try {
      return await this.protocol.connect();
    } catch (error) {
      throw this.protocol.translate(error);
    }
  }

  private reuse(): S | null {
    for (let session = this.idle.pop(); session !== undefined; session = this.idle.pop()) {
      if (this.protocol.alive?.(session) !== false) return session;
      void this.drop(session);
    }
    return null;
  }

  private async closeIdle(): Promise<void> {
    await Promise.all(this.idle.splice(0).map((session) => this.drop(session)));
  }
}
