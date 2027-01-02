import { GAME_SORTS, PLATFORMS } from '@vault5/contracts';
import { z } from 'zod';
import { t } from '../i18n.ts';
import type { Viewer } from '../store.ts';

export const text = (max: number) => z.string().trim().max(max);
export const optionalText = (max: number) =>
  text(max)
    .nullable()
    .transform((value) => value || null);

export const sha256 = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^([0-9a-f]{64})?$/, {
    error: () => t`El SHA-256 tiene 64 caracteres hexadecimales.`,
  })
  .nullable()
  .transform((value) => value || null);

export const idArray = z.array(z.string().max(100)).max(20_000);

/** Separados por comas. */
const idList = z
  .string()
  .max(5000)
  .transform((value) => value.split(',').filter(Boolean))
  .optional();

const catalogQuery = z.object({
  q: text(100).default(''),
  platform: z.enum(PLATFORMS).optional(),
  genre: text(40).optional(),
  /** Así pide la consola sus favoritos. */
  ids: idList,
  /** Y así, lo que tiene instalado. */
  titleIds: idList,
  sort: z.enum(GAME_SORTS).default('title'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

export const toGameQuery = (input: unknown, missing: boolean, viewer: Viewer) => {
  const { q, platform, genre, ids, titleIds, ...query } = catalogQuery.parse(input);
  return {
    ...query,
    search: q,
    platform: platform ?? null,
    genre: genre || null,
    ids: ids ?? null,
    titleIds: titleIds ?? null,
    missing,
    viewer,
  };
};

/** Un hash de referencia distinto invalida la verificación anterior. */
export const withRehash = <T extends { sha256?: string | null | undefined }>(
  file: { sha256: string | null },
  changes: T,
) =>
  changes.sha256 === undefined || changes.sha256 === file.sha256
    ? changes
    : { ...changes, integrity: 'unverified' as const };

export const idOf = (request: { params: unknown }) =>
  z.object({ id: z.string() }).parse(request.params).id;
