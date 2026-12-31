import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  scrypt,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Sin 0/O, 1/I/L: el código se lee en una pantalla y se escribe con el mando. */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export class SecretBox {
  private readonly encryptionKey: Buffer;
  private readonly signingKey: Buffer;

  constructor(secret: string) {
    const derive = (purpose: string) =>
      Buffer.from(hkdfSync('sha256', secret, 'vault5', purpose, 32));
    this.encryptionKey = derive('source-secrets');
    this.signingKey = derive('cover-links');
  }

  encrypt(plain: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }

  decrypt(sealed: string): string {
    const bytes = Buffer.from(sealed, 'base64');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.encryptionKey,
      bytes.subarray(0, IV_BYTES),
    );
    decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    const data = bytes.subarray(IV_BYTES + TAG_BYTES);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  sign(payload: string): string {
    return createHmac('sha256', this.signingKey).update(payload).digest('base64url');
  }

  verify(payload: string, signature: string): boolean {
    return safeEqual(this.sign(payload), signature);
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Compara resúmenes para no filtrar la longitud ni el contenido por tiempo. */
export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export function newToken(): string {
  return `v5_${randomBytes(32).toString('base64url')}`;
}

export function newCode(): string {
  return Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

/** Con N = 2^15 usa 32 MB de memoria: una de las combinaciones que recomienda OWASP para scrypt. */
export const PASSWORD_COST = 2 ** 15;
const scryptOptions = (cost: number) => ({ N: cost, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const HASH_BYTES = 32;

/** Guarda el coste y la sal junto al resumen: `scrypt$<N>$<sal>$<resumen>`. */
export function hashPassword(password: string, cost = PASSWORD_COST): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize(), salt, HASH_BYTES, scryptOptions(cost));
  return ['scrypt', cost, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

/** Se compara aunque el usuario no exista, para que el tiempo no lo delate. */
const NOBODY = `scrypt$${PASSWORD_COST}$${randomBytes(16).toString('base64url')}$${randomBytes(HASH_BYTES).toString('base64url')}`;

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [, cost, salt = '', expected = ''] = (stored ?? NOBODY).split('$');
  const actual = await new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password.normalize(),
      Buffer.from(salt, 'base64url'),
      HASH_BYTES,
      scryptOptions(Number(cost)),
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
  return timingSafeEqual(actual, Buffer.from(expected, 'base64url')) && stored !== null;
}
