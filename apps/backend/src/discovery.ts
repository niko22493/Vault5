import { createSocket, type Socket } from 'node:dgram';
import { DISCOVERY_MESSAGE, type DiscoveryReply } from '@vault5/contracts';

/**
 * Responde a las consolas que buscan servidores en la red local. Solo dice el nombre, la versión y
 * el puerto; para entrar hace falta una cuenta. La respuesta es corta a propósito: así no sirve
 * para amplificar un ataque si alguien expone el puerto a Internet.
 */
export function startDiscovery(
  options: { host: string; port: number; reply: DiscoveryReply },
  onError: (error: Error) => void,
): Promise<Socket | null> {
  const payload = Buffer.from(JSON.stringify({ vault5: 1, ...options.reply }));
  const socket = createSocket('udp4');
  socket.on('message', (message, sender) => {
    if (message.length !== DISCOVERY_MESSAGE.length) return;
    if (message.toString('latin1') !== DISCOVERY_MESSAGE) return;
    // Si no se puede responder, la consola lo intenta de nuevo o se escribe la dirección a mano.
    socket.send(payload, sender.port, sender.address, () => undefined);
  });
  return new Promise((resolve) => {
    socket.once('error', (error) => {
      // El puerto puede estar ocupado. Lo demás funciona igual.
      onError(error);
      socket.close();
      resolve(null);
    });
    socket.bind(options.port, options.host, () => {
      socket.removeAllListeners('error');
      socket.on('error', onError);
      resolve(socket);
    });
  });
}
