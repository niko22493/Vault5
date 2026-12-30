import type { z } from 'zod';
import { FtpProvider, ftpConfigSchema } from './ftp.ts';
import { HttpProvider, httpConfigSchema } from './http.ts';
import { LocalProvider, localConfigSchema } from './local.ts';
import { SftpProvider, sftpConfigSchema } from './sftp.ts';
import { SmbProvider, smbConfigSchema } from './smb.ts';
import type { SourceProvider } from './types.ts';

export interface ProviderContext {
  libraryDir: string;
}

interface ProviderDefinition {
  /** Campos que se guardan cifrados y nunca se devuelven por la API. */
  secretKeys: readonly string[];
  schema: z.ZodType;
  create(config: unknown, context: ProviderContext): SourceProvider;
}

function define<S extends z.ZodType>(
  schema: S,
  secretKeys: readonly (keyof z.infer<S> & string)[],
  create: (config: z.infer<S>, context: ProviderContext) => SourceProvider,
): ProviderDefinition {
  return {
    schema,
    secretKeys,
    create: (config, context) => create(schema.parse(config), context),
  };
}

/** Para añadir un origen: implementa `SourceProvider` y regístralo aquí. */
export const providers = {
  http: define(httpConfigSchema, ['headers'], (config) => new HttpProvider(config)),
  smb: define(smbConfigSchema, ['password'], (config) => new SmbProvider(config)),
  ftp: define(ftpConfigSchema, ['password'], (config) => new FtpProvider(config)),
  sftp: define(
    sftpConfigSchema,
    ['password', 'privateKey', 'passphrase'],
    (config) => new SftpProvider(config),
  ),
  local: define(
    localConfigSchema,
    [],
    (config, { libraryDir }) => new LocalProvider(config, libraryDir),
  ),
} satisfies Record<string, ProviderDefinition>;

export type SourceKind = keyof typeof providers;
export const SOURCE_KINDS = Object.keys(providers) as [SourceKind, ...SourceKind[]];

export function providerFor(kind: SourceKind): ProviderDefinition {
  return providers[kind];
}
