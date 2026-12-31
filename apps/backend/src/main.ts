import type { Socket } from 'node:dgram';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DISCOVERY_PORT } from '@vault5/contracts';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { startDiscovery } from './discovery.ts';
import { VERSION } from './version.ts';

function start() {
  try {
    const config = loadConfig(process.env);
    mkdirSync(config.dataDir, { recursive: true });
    const databaseFile = join(config.dataDir, 'vault5.sqlite');
    return { config, ...createApp({ config, databaseFile }) };
  } catch (error) {
    // Un mensaje legible: es el fallo más probable en el primer arranque.
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

const { config, server } = start();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.log.info(`Recibido ${signal}, cerrando`);
    void server.close().then(() => process.exit(0));
  });
}

let discovery: Socket | null = null;
server.addHook('onClose', async () => void discovery?.close());
await server.listen({ host: config.host, port: config.port });
if (config.discovery) {
  const reply = {
    name: config.serverName,
    version: VERSION,
    port: config.publicPort ?? config.port,
  };
  discovery = await startDiscovery({ host: config.host, port: DISCOVERY_PORT, reply }, (error) =>
    server.log.warn({ err: error }, 'Las consolas no podrán encontrar este servidor solas'),
  );
}
