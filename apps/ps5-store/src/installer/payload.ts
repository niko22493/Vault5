import { FileSystem, Payloads } from '@ps5-react/core';
import { AppError } from '../domain/errors.ts';
import { t } from '../i18n/index.ts';

/** Envía al cargador uno de los programas del apartado `payloads` de app.json y devuelve lo que contesta. */
export function runPayload(name: string, request: string): string {
  const result = Payloads.send(`${FileSystem.appDir}/${name}`, { request, answer: true });
  if (result.ok) return result.answer?.trim() ?? '';
  throw new AppError(
    'INSTALLER_UNAVAILABLE',
    t`No hay ningún cargador de payloads activo en la consola. Inícialo y reintenta.`,
  );
}
