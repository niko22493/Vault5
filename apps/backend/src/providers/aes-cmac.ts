import { createCipheriv } from 'node:crypto';

const BLOCK = 16;

/** Multiplica por dos en GF(2^128), como pide RFC 4493 §2.3 para sacar las subclaves. */
function double(block: Buffer): Buffer {
  const value = BigInt(`0x${block.toString('hex')}`);
  const shifted = BigInt.asUintN(128, value << 1n) ^ (value >> 127n ? 0x87n : 0n);
  return Buffer.from(shifted.toString(16).padStart(BLOCK * 2, '0'), 'hex');
}

/**
 * Firma AES-128-CMAC (RFC 4493). Es el último bloque de cifrar en CBC con el vector inicial a cero, así
 * que todo el mensaje va en una sola llamada nativa en vez de bloque a bloque desde JavaScript.
 */
export function aesCmac(key: Buffer): (message: Buffer) => Buffer {
  const zeros = Buffer.alloc(BLOCK);
  const cbc = () => createCipheriv('aes-128-cbc', key, zeros).setAutoPadding(false);
  const whole = double(cbc().update(zeros));
  const padded = double(whole);

  return (message) => {
    const start = Math.max(0, Math.ceil(message.length / BLOCK) - 1) * BLOCK;
    const tail = message.subarray(start);
    const last = Buffer.from(tail.length === BLOCK ? whole : padded);
    for (const [index, byte] of tail.entries()) last[index]! ^= byte;
    if (tail.length < BLOCK) last[tail.length]! ^= 0x80;
    const cipher = cbc();
    cipher.update(message.subarray(0, start));
    return cipher.update(last);
  };
}
