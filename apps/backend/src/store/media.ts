import { randomUUID } from 'node:crypto';
import { imageRatio } from '../pkg-metadata.ts';
import type { Database, Row } from './database.ts';

/** De dónde salió una imagen. Las del usuario nunca se sustituyen solas. */
export type ImageOrigin = 'package' | 'provider' | 'user';

export type MediaKind = 'backdrop' | 'screenshot';

export interface ImageData {
  mime: string;
  data: Uint8Array;
  /** De dónde se descargó, si se puede volver a ver allí. */
  url?: string;
}

/** Una imagen guardada. Si no tiene datos, hay que verla en `url`. */
export interface StoredImage {
  mime: string;
  data: Buffer;
  url: string | null;
}

/** Imagen que todavía se ve directamente de PlayStation Store. */
export interface RemoteImage {
  table: 'covers' | 'media';
  /** El del juego en las carátulas y el suyo en las demás. */
  id: string;
  url: string;
}

export interface Trailer {
  id: string;
  gameId: string;
  url: string;
}

const NO_DATA = new Uint8Array();

/** Solo se puede dejar fuera lo que tiene dirección. */
const savedData = ({ data, url }: ImageData, keep: boolean) =>
  keep || url === undefined ? data : NO_DATA;

export interface MediaRef {
  id: string;
  kind: MediaKind;
  origin: ImageOrigin;
}

const toMediaRef = (row: Row): MediaRef => ({
  id: row.id as string,
  kind: row.kind as MediaKind,
  origin: row.origin as ImageOrigin,
});

const toImage = (row: Row): StoredImage => ({
  mime: row.mime as string,
  data: Buffer.from(row.data as Uint8Array),
  url: row.url as string | null,
});

const toTrailer = (row: Row): Trailer => ({
  id: row.id as string,
  gameId: row.game_id as string,
  url: row.url as string,
});

/** Carátulas, fondos, capturas y tráilers. */
export class MediaStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Con `keep` a false solo se guarda su dirección, si la tiene. */
  setCover(gameId: string, image: ImageData, origin: ImageOrigin, keep = true): void {
    this.db.run(
      `INSERT INTO covers (game_id, mime, data, url, updated_at, origin, ratio)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (game_id) DO UPDATE SET mime = excluded.mime, data = excluded.data,
         url = excluded.url, updated_at = excluded.updated_at, origin = excluded.origin,
         ratio = excluded.ratio`,
      gameId,
      image.mime,
      savedData(image, keep),
      image.url ?? null,
      Date.now(),
      origin,
      imageRatio(image.data),
    );
  }

  getCover(gameId: string): StoredImage | null {
    const row = this.db.get('SELECT mime, data, url FROM covers WHERE game_id = ?', gameId);
    return row ? toImage(row) : null;
  }

  list(gameId: string): MediaRef[] {
    return this.of([gameId]).get(gameId) ?? [];
  }

  /** Como `addonsOf`. */
  of(gameIds: readonly string[]): Map<string, MediaRef[]> {
    const rows = this.db.all(
      `SELECT id, game_id, kind, origin FROM media
       WHERE game_id IN (SELECT value FROM json_each(?)) ORDER BY kind, position`,
      JSON.stringify(gameIds),
    );
    const groups = Map.groupBy(rows, (row) => row.game_id as string);
    return new Map([...groups].map(([id, group]) => [id, group.map(toMediaRef)]));
  }

  /** `keep`, como en `setCover`. */
  add(gameId: string, kind: MediaKind, image: ImageData, origin: ImageOrigin, keep = true): void {
    this.db.run(
      `INSERT INTO media (id, game_id, kind, origin, position, mime, data, url)
       VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM media WHERE game_id = ?),
         ?, ?, ?)`,
      randomUUID(),
      gameId,
      kind,
      origin,
      gameId,
      image.mime,
      savedData(image, keep),
      image.url ?? null,
    );
  }

  get(gameId: string, id: string): StoredImage | null {
    const row = this.db.get(
      'SELECT mime, data, url FROM media WHERE id = ? AND game_id = ?',
      id,
      gameId,
    );
    return row ? toImage(row) : null;
  }

  delete(gameId: string, id: string): boolean {
    return this.db.run('DELETE FROM media WHERE id = ? AND game_id = ?', id, gameId) > 0;
  }

  deleteFrom(gameId: string, origin: ImageOrigin): void {
    this.db.run('DELETE FROM media WHERE game_id = ? AND origin = ?', gameId, origin);
  }

  remoteImages(): RemoteImage[] {
    return this.db
      .all(
        `SELECT 'covers' AS source, game_id AS id, url FROM covers
         WHERE url IS NOT NULL AND length(data) = 0
       UNION ALL SELECT 'media', id, url FROM media WHERE url IS NOT NULL AND length(data) = 0`,
      )
      .map((row) => ({
        table: row.source as RemoteImage['table'],
        id: row.id as string,
        url: row.url as string,
      }));
  }

  /** No hace nada si entretanto cambió por otra. */
  keepImage({ table, id, url }: RemoteImage, { mime, data }: ImageData): void {
    const key = table === 'covers' ? 'game_id' : 'id';
    this.db.run(
      `UPDATE ${table} SET mime = ?, data = ? WHERE ${key} = ? AND url = ?`,
      mime,
      data,
      id,
      url,
    );
  }

  getTrailer(gameId: string): Trailer | null {
    const row = this.db.get('SELECT * FROM trailers WHERE game_id = ?', gameId);
    return row ? toTrailer(row) : null;
  }

  trailers(): Trailer[] {
    return this.db.all('SELECT * FROM trailers').map(toTrailer);
  }

  /** El identificador cambia con la dirección: es también el nombre del fichero guardado. */
  setTrailer(gameId: string, url: string | null): void {
    if (url !== null && this.getTrailer(gameId)?.url === url) return;
    this.db.run('DELETE FROM trailers WHERE game_id = ?', gameId);
    if (url === null) return;
    this.db.run(
      'INSERT INTO trailers (game_id, id, url) VALUES (?, ?, ?)',
      gameId,
      randomUUID(),
      url,
    );
  }
}
