import { DEFAULT_PORT } from './types.ts';

/**
 * Interpreta lo que el usuario escribe con el mando: `192.168.1.20:8787`,
 * `nas.local` o `vault.midominio.com`. El parser es propio porque el runtime de
 * la consola no garantiza `URL`.
 *
 * Regla de seguridad: HTTP sin cifrar solo se admite en la red local. Hacia
 * Internet el token viajaría en claro, así que ahí se exige HTTPS.
 */
export type ServerAddress =
  | { ok: true; baseUrl: string; host: string; port: number; scope: 'lan' | 'remote' }
  | { ok: false; code: AddressErrorCode; message: string };

export type AddressErrorCode =
  | 'EMPTY'
  | 'INVALID_SCHEME'
  | 'INVALID_HOST'
  | 'INVALID_PORT'
  | 'PATH_NOT_ALLOWED'
  | 'INSECURE_REMOTE';

const fail = (code: AddressErrorCode, message: string): ServerAddress => ({
  ok: false,
  code,
  message,
});

function parseIpv4(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^(0|[1-9]\d{0,2})$/.test(part) ? Number(part) : 256));
  return octets.every((octet) => octet <= 255) ? octets : null;
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a = 0, b = 0] = octets;
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    // CGNAT: lo usan redes superpuestas como Tailscale, que ya cifran el tráfico.
    (a === 100 && b >= 64 && b <= 127)
  );
}

const LOCAL_SUFFIXES = ['.local', '.lan', '.home.arpa', '.internal', '.localhost'];

function isLocalName(host: string): boolean {
  return !host.includes('.') || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export function parseServerAddress(input: string): ServerAddress {
  const text = input.trim().toLowerCase();
  if (text === '') return fail('EMPTY', 'Escribe una IP con puerto o un dominio.');

  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/.exec(text);
  const scheme = schemeMatch?.[1] ?? null;
  if (scheme !== null && scheme !== 'http' && scheme !== 'https') {
    return fail('INVALID_SCHEME', 'La dirección debe empezar por http:// o https://.');
  }

  const authority = (schemeMatch?.[2] ?? text).replace(/\/$/, '');
  if (/[/?#]/.test(authority)) {
    return fail('PATH_NOT_ALLOWED', 'Escribe solo la dirección del servidor, sin rutas.');
  }

  const match = /^([a-z0-9.-]+)(?::(\d*))?$/.exec(authority);
  const host = match?.[1];
  if (match === null || host === undefined) {
    return fail('INVALID_HOST', 'La dirección no es válida. Ejemplo: 192.168.1.20:8787.');
  }

  const octets = parseIpv4(host);
  const looksNumeric = /^[\d.]+$/.test(host);
  const validName = host
    .split('.')
    .every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  if ((looksNumeric && octets === null) || !validName || host.length > 253) {
    return fail('INVALID_HOST', 'La dirección no es válida. Ejemplo: 192.168.1.20:8787.');
  }

  const isLan = octets !== null ? isPrivateIpv4(octets) : isLocalName(host);
  const secure = scheme === null ? !isLan : scheme === 'https';
  if (!secure && !isLan) {
    return fail('INSECURE_REMOTE', 'Fuera de la red local hace falta HTTPS.');
  }

  let port = secure ? 443 : DEFAULT_PORT;
  if (match[2] !== undefined) {
    port = Number(match[2]);
    if (match[2] === '' || port < 1 || port > 65535) {
      return fail('INVALID_PORT', 'El puerto debe estar entre 1 y 65535.');
    }
  }

  const suffix = secure && port === 443 ? '' : `:${port}`;
  return {
    ok: true,
    baseUrl: `${secure ? 'https' : 'http'}://${host}${suffix}`,
    host,
    port,
    scope: isLan ? 'lan' : 'remote',
  };
}
