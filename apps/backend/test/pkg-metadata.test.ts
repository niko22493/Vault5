import { describe, expect, it } from 'vitest';
import {
  MAX_IMAGE_BYTES,
  consoleImageMime,
  imageRatio,
  metadataFromFileName,
  readPackageMetadata,
} from '../src/pkg-metadata.ts';
import { PNG, fakePackage, fakePs5Package } from './fixtures.ts';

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
  it('lee título, versión, icono y fondo de la cabecera', async () => {
    const data = fakePackage(
      { TITLE: 'Título real', APP_VER: '01.07', PARENTAL_LEVEL: 9 },
      0,
      true,
    );
    expect(await readPackageMetadata('x.pkg', data.length, readerOf(data))).toEqual({
      kind: 'game',
      title: 'Título real',
      titleId: 'CUSA00001',
      contentId: 'EP0001-CUSA00001_00-VAULT5TESTGAME01',
      version: '01.07',
      platform: 'ps4',
      minAge: 18,
      minFirmware: null,
      icon: PNG,
      backdrop: PNG,
    });
  });

  it('lee los paquetes de PS5', async () => {
    const param = {
      contentVersion: '01.002.000',
      ageLevel: { default: 7 },
      localizedParameters: {
        defaultLanguage: 'en-US',
        'en-US': { titleName: 'Title' },
        'es-ES': { titleName: 'Título' },
      },
    };
    const read = (data: Buffer) => readPackageMetadata('x.pkg', data.length, readerOf(data));
    expect(await read(fakePs5Package(param))).toMatchObject({
      kind: 'game',
      title: 'Título',
      titleId: 'PPSA00001',
      minAge: 7,
      version: '01.002.000',
      platform: 'ps5',
      icon: PNG,
    });
    for (const [required, firmware] of [
      ['0x1040000000000000', '10.40'],
      ['0x0403000000000000', '4.03'],
      ['0x0000000000000000', null],
      ['lo que sea', null],
    ]) {
      const asking = fakePs5Package({ ...param, requiredSystemSoftwareVersion: required });
      expect((await read(asking)).minFirmware).toBe(firmware);
    }
    expect((await read(fakePs5Package(param, { flags: 0x4a020000 }))).kind).toBe('update');
    expect((await read(fakePs5Package(param, { type: 0x21 }))).kind).toBe('dlc');
    const broken = fakePs5Package(param);
    broken.writeBigUInt64LE(10n ** 12n, 0x58);
    expect((await read(broken)).title).toBe('x');
  });

  it('distingue actualizaciones y DLC por sus datos y, si no los hay, por el nombre', async () => {
    const kindOf = async (name: string, data: Buffer) =>
      (await readPackageMetadata(name, data.length, readerOf(data))).kind;
    const sfo = (CATEGORY: string) => fakePackage({ TITLE: 'x', CATEGORY });
    expect(await kindOf('x.pkg', sfo('gp'))).toBe('update');
    expect(await kindOf('x.pkg', sfo('ac'))).toBe('dlc');
    expect(await kindOf('Juego update.pkg', sfo('gd'))).toBe('game');
    const unknown = Buffer.alloc(500, 1);
    expect(await kindOf('Juego_UPDATE_v1.02.pkg', unknown)).toBe('update');
    expect(await kindOf('Juego [DLC] Traje.pkg', unknown)).toBe('dlc');
    expect(await kindOf('Dispatch.pkg', unknown)).toBe('game');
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

describe('consoleImageMime', () => {
  /** Cabecera de un JPEG con un segmento APP0 antes del tamaño. */
  const jpeg = (width: number, height: number) => {
    const data = Buffer.alloc(40);
    data.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8]);
    data.writeUInt16BE(height, 13);
    data.writeUInt16BE(width, 15);
    return data;
  };

  it('se guía por el contenido', () => {
    expect(consoleImageMime(PNG)).toBe('image/png');
    expect(imageRatio(PNG)).toBe(1);
    expect(imageRatio(jpeg(600, 900))).toBeCloseTo(2 / 3);
    expect(imageRatio(Buffer.from('nada'))).toBeNull();
    expect(consoleImageMime(jpeg(1920, 1080))).toBe('image/jpeg');
    expect(consoleImageMime(Buffer.from('<svg onload="alert(1)"></svg>'))).toBeNull();
    expect(consoleImageMime(Buffer.from([0xff, 0xd8, 0xff]))).toBeNull();
  });

  it('rechaza lo que la consola no puede dibujar', () => {
    expect(consoleImageMime(jpeg(3840, 2160))).toBeNull();
    expect(consoleImageMime(Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]))).toBeNull();
    expect(consoleImageMime(Buffer.from('RIFF....WEBPVP8 ............'))).toBeNull();
  });
});
