import type { SecretBox } from '../crypto.ts';
import type { Game, PackageFile } from '../store.ts';

const IMAGE_LINK_MS = 24 * 60 * 60 * 1000;
/** Una instalación grande puede durar horas, y la cola de la consola guarda la dirección. */
const LIVE_LINK_MS = 7 * 24 * 60 * 60 * 1000;

/** `version` cambia con la imagen: así una dirección siempre devuelve lo mismo. */
export const imagePayload = (game: Game, version: string, expires: number) =>
  `${game.id}|${version}|${expires}`;

export const livePayload = (id: string, deviceId: string, expires: number) =>
  `live|${deviceId}|${id}|${expires}`;

/** Direcciones firmadas, para lo que no puede enviar el token. */
export class Links {
  private readonly box: SecretBox;

  constructor(box: SecretBox) {
    this.box = box;
  }

  image(game: Game, path: string, version: string): string {
    // Redondeado para que la dirección no cambie en cada consulta y la caché sirva de algo.
    const expires = (Math.floor(Date.now() / IMAGE_LINK_MS) + 2) * IMAGE_LINK_MS;
    const signature = this.box.sign(imagePayload(game, version, expires));
    return `/api/v1/games/${game.id}/${path}?exp=${expires}&sig=${signature}`;
  }

  cover(game: Game): string | null {
    const { coverUpdatedAt } = game;
    return coverUpdatedAt === null ? null : this.image(game, 'cover', String(coverUpdatedAt));
  }

  media(game: Game, mediaId: string): string {
    return this.image(game, `media/${mediaId}`, mediaId);
  }

  /**
   * El instalador añade sus propios parámetros a la dirección, así que la firma va en la ruta. Es de una
   * consola: deja de servir al quitarla. Sin consola (null) no hay dirección.
   */
  live(file: PackageFile & { sizeBytes: number | null }, deviceId: string | null): string | null {
    if (deviceId === null || file.sizeBytes === null || file.format !== 'pkg') return null;
    const expires = (Math.floor(Date.now() / LIVE_LINK_MS) + 2) * LIVE_LINK_MS;
    const signature = this.box.sign(livePayload(file.id, deviceId, expires));
    return `/api/v1/live/${expires}/${deviceId}/${signature}/${file.id}.pkg`;
  }
}
