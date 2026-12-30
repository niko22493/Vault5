import { describe, expect, it } from 'vitest';
import { imageMime, metadataFromFileName, readPackageMetadata } from '../src/pkg-metadata.ts';
import { PNG, fakePackage } from './fixtures.ts';

const readerOf = (data: Buffer) => async (offset: number, length: number) =>
  data.subarray(offset, offset + length);

describe('metadataFromFileName', () => {
  it.each([
    ['Mi Juego [CUSA12345] v1.05.pkg', 'Mi Juego', 'CUSA12345', '1.05', 'ps4'],
    [
      'Aventura_Espacial-PPSA01234-01.002.003.fpkg',
      'Aventura Espacial',
      'PPSA01234',
      '01.002.003',
      'ps5',
    ],
    ['Juego 2 (EUR).pkg', 'Juego 2', null, null, 'ps4'],
    ['CUSA12345.pkg', 'CUSA12345', 'CUSA12345', null, 'ps4'],
  ])('%s', (name, title, titleId, version, platform) => {
    expect(metadataFromFileName(name)).toMatchObject({ title, titleId, version, platform });
  });
});

describe('readPackageMetadata', () => {
  it('lee título, versión e icono de la cabecera', async () => {
    const data = fakePackage({ TITLE: 'Título real', APP_VER: '01.07' });
    expect(await readPackageMetadata('x.pkg', data.length, readerOf(data))).toEqual({
      title: 'Título real',
      titleId: 'CUSA00001',
      contentId: 'EP0001-CUSA00001_00-VAULT5TESTGAME01',
      version: '01.07',
      platform: 'ps4',
      icon: PNG,
    });
  });

  it('recurre al nombre si el formato es otro', async () => {
    const data = Buffer.alloc(4096, 1);
    const result = await readPackageMetadata('Demo PPSA00002.pkg', data.length, readerOf(data));
    expect(result).toMatchObject({ title: 'Demo', titleId: 'PPSA00002', icon: null });
  });

  it('soporta cabeceras con posiciones imposibles', async () => {
    const data = fakePackage({ TITLE: 'x' });
    data.writeUInt32BE(0xfffffff0, 0x18);
    const outside = await readPackageMetadata('Roto.pkg', data.length, readerOf(data));
    expect(outside.title).toBe('Roto');

    const truncated = fakePackage({ TITLE: 'x' });
    truncated.writeUInt32BE(0xffffffff, 0x200 + 20);
    expect(
      (await readPackageMetadata('Roto.pkg', truncated.length, readerOf(truncated))).title,
    ).toBe('Roto');
  });
});

describe('imageMime', () => {
  it('se guía por el contenido', () => {
    expect(imageMime(PNG)).toBe('image/png');
    expect(imageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(
      'image/jpeg',
    );
    expect(imageMime(Buffer.from('<svg onload="alert(1)">'))).toBeNull();
  });
});
