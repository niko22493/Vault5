import {
  DISCOVERY_MESSAGE,
  DISCOVERY_PORT,
  parseDiscoveryReply,
  parseServerAddress,
} from '@vault5/contracts';

export interface FoundServer {
  name: string;
  baseUrl: string;
}

/** Difusión UDP en la red local, con la forma de `LocalNetwork.broadcast`. */
export type Broadcast = (options: {
  port: number;
  message: string;
  timeoutMs?: number;
}) => Promise<{ address: string; port: number; text: string }[]>;

const TIMEOUT_MS = 2000;

/**
 * Servidores Vault5 de la red local. La dirección sale de quien responde y no de lo que dice la
 * respuesta: cualquiera de la red puede contestar, pero no en nombre de otro.
 */
export async function findServers(broadcast: Broadcast): Promise<FoundServer[]> {
  const replies = await broadcast({
    port: DISCOVERY_PORT,
    message: DISCOVERY_MESSAGE,
    timeoutMs: TIMEOUT_MS,
  });
  const found = new Map<string, FoundServer>();
  for (const { address, text } of replies) {
    const reply = parseDiscoveryReply(text);
    if (!reply) continue;
    const server = parseServerAddress(`${address}:${reply.port}`);
    // Fuera de la red local solo se admite HTTPS, y aquí responde un servidor sin él.
    if (server.ok && server.baseUrl.startsWith('http://'))
      found.set(server.baseUrl, { name: reply.name, baseUrl: server.baseUrl });
  }
  return [...found.values()];
}
