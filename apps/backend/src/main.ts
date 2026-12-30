import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from './app.ts';
import { loadConfig, type Config } from './config.ts';

function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (error) {
    // Un mensaje legible: es el fallo más probable en el primer arranque.
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

const config = readConfig();
mkdirSync(config.dataDir, { recursive: true });
const { server } = createApp({ config, databaseFile: join(config.dataDir, 'vault5.sqlite') });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.log.info(`Recibido ${signal}, cerrando`);
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ host: config.host, port: config.port });
