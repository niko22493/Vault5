import { resolve } from 'node:path';
import { DEFAULT_PORT } from '@vault5/contracts';
import { z } from 'zod';

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const secret = (name: string) =>
  z
    .string({ error: `Falta ${name}. Consulta .env.example.` })
    .min(32, `${name} debe tener al menos 32 caracteres.`)
    .refine((value) => !value.startsWith('cambia-esto'), `Cambia el valor de ejemplo de ${name}.`);

const schema = z.object({
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65535).default(DEFAULT_PORT),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
  VAULT5_SERVER_NAME: z.string().min(1).max(60).default('Vault5'),
  VAULT5_DATA_DIR: z.string().default('./data'),
  VAULT5_LIBRARY_DIR: z.string().default('./library'),
  VAULT5_ADMIN_TOKEN: secret('VAULT5_ADMIN_TOKEN'),
  VAULT5_SECRET_KEY: secret('VAULT5_SECRET_KEY'),
  VAULT5_GAME_INFO: z.enum(['manual', 'auto', 'off']).default('manual'),
  VAULT5_STORE_UPDATES: z
    .enum(['on', 'off'])
    .default('on')
    .transform((value) => value === 'on'),
  VAULT5_TRUST_PROXY: flag,
  VAULT5_CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
});

export interface Config {
  host: string;
  port: number;
  logLevel: string;
  serverName: string;
  dataDir: string;
  libraryDir: string;
  adminToken: string;
  secretKey: string;
  /** Cuándo se buscan descripciones y capturas en PlayStation Store. */
  gameInfo: 'manual' | 'auto' | 'off';
  /** Si se buscan en GitHub versiones nuevas de la tienda para la consola. */
  storeUpdates: boolean;
  trustProxy: boolean;
  corsOrigins: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuración no válida:\n${z.prettifyError(parsed.error)}`);
  }
  const value = parsed.data;
  return {
    host: value.HOST,
    port: value.PORT,
    logLevel: value.LOG_LEVEL,
    serverName: value.VAULT5_SERVER_NAME,
    dataDir: resolve(value.VAULT5_DATA_DIR),
    libraryDir: resolve(value.VAULT5_LIBRARY_DIR),
    adminToken: value.VAULT5_ADMIN_TOKEN,
    secretKey: value.VAULT5_SECRET_KEY,
    gameInfo: value.VAULT5_GAME_INFO,
    storeUpdates: value.VAULT5_STORE_UPDATES,
    trustProxy: value.VAULT5_TRUST_PROXY,
    corsOrigins: value.VAULT5_CORS_ORIGINS,
  };
}
