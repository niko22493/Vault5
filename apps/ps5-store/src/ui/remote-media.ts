/**
 * Imágenes y tráilers que el servidor no guarda: su dirección lleva a PlayStation Store. Si la consola no
 * llega hasta allí, que es lo normal cuando se bloquea la conexión con Sony, los trae el servidor.
 */
import { useState } from 'react';
import { useServices, useSettings } from '../services.ts';

export const throughServer = (url: string) => `${url}${url.includes('?') ? '&' : '?'}via=server`;

type Stage = 'direct' | 'server' | 'broken';

export interface RemoteMedia {
  /** null si no hay o no se ha podido cargar por ningún camino. */
  uri: string | null;
  onLoad: () => void;
  /** Dice si era el último camino. */
  onError: () => boolean;
}

/** Prueba la dirección directa y luego la del servidor, y recuerda cuál funciona en esta consola. */
export function useRemoteMedia(url: string | null): RemoteMedia {
  const { settings } = useServices();
  const { relayMedia } = useSettings();
  const [state, setState] = useState<{ url: string | null; stage: Stage }>({
    url,
    stage: 'direct',
  });
  const stage = state.url === url ? state.stage : 'direct';
  const relayed = relayMedia || stage === 'server';
  return {
    uri: url === null || stage === 'broken' ? null : relayed ? throughServer(url) : url,
    onLoad: () => {
      // Por el servidor sí y directamente no: las demás ya no esperan a que falle.
      if (stage === 'server' && !relayMedia) settings.change({ relayMedia: true });
    },
    onError: () => {
      setState({ url, stage: relayed ? 'broken' : 'server' });
      return relayed;
    },
  };
}
