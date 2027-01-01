import type { Socket } from 'node:dgram';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DISCOVERY_PORT } from '@vault5/contracts';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { startDiscovery } from './discovery.ts';
import { inLanguage } from './i18n.ts';
import { VERSION } from './version.ts';

function create() {
  const config = loadConfig(process.env);
  mkdirSync(config.dataDir, { recursive: true });
  const databaseFile = join(config.dataDir, 'vault5.sqlite');
  return { config, ...createApp({ config, databaseFile }) };
}

function start() {
  const explain = (error: unknown) => console.error(error instanceof Error ? error.message : error);
  try {
    return create();
  } catch (error) {
    // Un mensaje legible: es el fallo más probable en el primer arranque. Todavía no se sabe en qué
    // idioma, así que se repite para decirlo también en inglés.
    explain(error);
    try {
      inLanguage('en', create);
    } catch (again) {
      explain(again);
    }
    process.exit(1);
  }
}

const { config, server, updates } = start();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.log.info(`Recibido ${signal}, cerrando`);
    void server.close().then(() => process.exit(0));
  });
}

let discovery: Socket | null = null;
server.addHook('onClose', async () => void discovery?.close());
await server.listen({ host: config.host, port: config.port });
updates?.watch((error) =>
  server.log.warn({ err: error }, 'No se pudo preparar la actualización de la tienda'),
);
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
