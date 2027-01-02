import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { aesCmac } from '../src/providers/aes-cmac.ts';

describe('firma AES-CMAC', () => {
  // Vectores oficiales: RFC 4493 §4.
  const key = Buffer.from('2b7e151628aed2a6abf7158809cf4f3c', 'hex');
  const message = Buffer.from(
    '6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e51' +
      '30c81c46a35ce411e5fbc1191a0a52eff69f2445df4f9b17ad2b417be66c3710',
    'hex',
  );
  it.each([
    [0, 'bb1d6929e95937287fa37d129b756746'],
    [16, '070a16b46b4d4144f79bdd9dd04a287c'],
    [40, 'dfa66747de9ae63030ca32611497c827'],
    [64, '51f0bebf7e3b9d92fc49741779363cfe'],
  ])('firma %i bytes como el estándar', (length, expected) => {
    expect(aesCmac(key)(message.subarray(0, length)).toString('hex')).toBe(expected);
  });

  it('firma lo mismo que smb3-client con cualquier tamaño y clave', async () => {
    const url = new URL('./connection/signing.js', import.meta.resolve('smb3-client'));
    const library = (await import(url.href)) as {
      aesCmac(key: Buffer, message: Buffer): Buffer;
    };
    for (let length = 0; length < 200; length += 1) {
      const randomKey = randomBytes(16);
      const randomMessage = randomBytes(length);
      expect(aesCmac(randomKey)(randomMessage)).toEqual(library.aesCmac(randomKey, randomMessage));
    }
  });
});
