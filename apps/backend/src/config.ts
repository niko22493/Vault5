import { resolve } from 'node:path';
import { DEFAULT_PORT } from '@vault5/contracts';
import { z } from 'zod';
import { LANGUAGES, t, type Language } from './i18n.ts';

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

/** Los valores de `.env.example`, en español y en inglés. */
const isExample = (value: string) => /^(cambia-esto|change-this)/.test(value);

const secret = (name: string) =>
  z
    .string({ error: () => t`Falta ${name}. Consulta .env.example.` })
    .min(32, { error: () => t`${name} debe tener al menos 32 caracteres.` })
    .refine((value) => !isExample(value), {
      error: () => t`Cambia el valor de ejemplo de ${name}.`,
    });

/** Docker Compose pasa como texto vacío lo que no está definido. */
const blankAsMissing = (value: unknown) => (value === '' ? undefined : value);

const onOff = z
  .enum(['on', 'off'])
  .default('on')
  .transform((value) => value === 'on');

export const username = z
  .string()
  .trim()
  .regex(/^[\p{L}\p{N}._-]{1,40}$/u, {
    error: () => t`El usuario admite letras, números, puntos y guiones.`,
  });
export const password = z
  .string()
  .min(8, { error: () => t`La contraseña debe tener al menos 8 caracteres.` })
  .max(200, { error: () => t`La contraseña es demasiado larga.` })
  .refine((value) => !isExample(value), { error: () => t`Cambia la contraseña de ejemplo.` });

const schema = z.object({
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65535).default(DEFAULT_PORT),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
  VAULT5_SERVER_NAME: z.string().min(1).max(60).default('Vault5'),
  VAULT5_DATA_DIR: z.string().default('./data'),
  VAULT5_LIBRARY_DIR: z.string().default('./library'),
  VAULT5_ADMIN_USER: z.preprocess(blankAsMissing, username.default('admin')),
  VAULT5_ADMIN_PASSWORD: z.preprocess(blankAsMissing, password.optional()),
  VAULT5_SECRET_KEY: secret('VAULT5_SECRET_KEY'),
  VAULT5_GAME_INFO: z.enum(['manual', 'auto', 'off']).default('manual'),
  VAULT5_GAME_INFO_LANGUAGE: z.preprocess(blankAsMissing, z.enum(LANGUAGES).default('es')),
  VAULT5_STORE_UPDATES: onOff,
  VAULT5_DISCOVERY: onOff,
  VAULT5_PUBLIC_PORT: z.preprocess(
    blankAsMissing,
    z.coerce.number().int().min(1).max(65535).optional(),
  ),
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
  adminUser: string;
  /** null si no se indica: entonces ya debe haber un administrador guardado. */
  adminPassword: string | null;
  secretKey: string;
  /** Cuándo se buscan descripciones y capturas en PlayStation Store. */
  gameInfo: 'manual' | 'auto' | 'off';
  /** En qué idioma se piden. */
  gameInfoLanguage: Language;
  /** Si se buscan en GitHub versiones nuevas de la tienda para la consola. */
  storeUpdates: boolean;
  /** Si responde a las consolas que buscan servidores en la red local. */
  discovery: boolean;
  /** Puerto con el que se llega desde fuera de Docker, si no es el mismo. */
  publicPort: number | null;
  trustProxy: boolean;
  corsOrigins: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(t`Configuración no válida:\n${z.prettifyError(parsed.error)}`);
  }
  const value = parsed.data;
  return {
    host: value.HOST,
    port: value.PORT,
    logLevel: value.LOG_LEVEL,
    serverName: value.VAULT5_SERVER_NAME,
    dataDir: resolve(value.VAULT5_DATA_DIR),
    libraryDir: resolve(value.VAULT5_LIBRARY_DIR),
    adminUser: value.VAULT5_ADMIN_USER,
    adminPassword: value.VAULT5_ADMIN_PASSWORD ?? null,
    secretKey: value.VAULT5_SECRET_KEY,
    gameInfo: value.VAULT5_GAME_INFO,
    gameInfoLanguage: value.VAULT5_GAME_INFO_LANGUAGE,
    storeUpdates: value.VAULT5_STORE_UPDATES,
    discovery: value.VAULT5_DISCOVERY,
    publicPort: value.VAULT5_PUBLIC_PORT ?? null,
    trustProxy: value.VAULT5_TRUST_PROXY,
    corsOrigins: value.VAULT5_CORS_ORIGINS,
  };
}
