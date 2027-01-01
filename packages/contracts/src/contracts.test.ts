import { describe, expect, it } from 'vitest';
import {
  ContractError,
  firmwareOf,
  parseDiscover,
  parseFavoriteIds,
  parseGameDetail,
  parseGameFiles,
  parseGamePage,
  parseServerAddress,
  compareVersions,
} from './index.ts';

describe('parseServerAddress', () => {
  it.each([
    ['192.168.1.20:9000', 'http://192.168.1.20:9000', 'lan'],
    ['192.168.1.20', 'http://192.168.1.20:8787', 'lan'],
    [' NAS.local ', 'http://nas.local:8787', 'lan'],
    ['100.100.1.2', 'http://100.100.1.2:8787', 'lan'],
    ['vault.example.com', 'https://vault.example.com', 'remote'],
    ['https://vault.example.com:8443/', 'https://vault.example.com:8443', 'remote'],
    ['https://10.0.0.2', 'https://10.0.0.2', 'lan'],
  ])('acepta %s', (input, baseUrl, scope) => {
    expect(parseServerAddress(input)).toMatchObject({ ok: true, baseUrl, scope });
  });

  it.each([
    ['', 'EMPTY'],
    ['ftp://nas.local', 'INVALID_SCHEME'],
    ['192.168.1.300', 'INVALID_HOST'],
    ['usuario@nas.local', 'INVALID_HOST'],
    ['-mal-.example.com', 'INVALID_HOST'],
    ['192.168.1.20:0', 'INVALID_PORT'],
    ['192.168.1.20:70000', 'INVALID_PORT'],
    ['nas.local/panel', 'PATH_NOT_ALLOWED'],
    ['http://vault.example.com', 'INSECURE_REMOTE'],
    ['http://8.8.8.8', 'INSECURE_REMOTE'],
    ['http://172.32.0.1', 'INSECURE_REMOTE'],
  ])('rechaza «%s»', (input, code) => {
    expect(parseServerAddress(input)).toMatchObject({ ok: false, code });
  });
});

it.each([
  ['1.10', '1.9', 1],
  ['01.05', '1.5', 0],
  ['01.000.000', '01.00', 0],
  ['01.002.000', '01.010.000', -1],
  ['', '1.0', -1],
])('compareVersions(%s, %s)', (a, b, sign) => {
  expect(Math.sign(compareVersions(a, b))).toBe(sign);
});

it.each([
  ['14.230.001', '14.23'],
  ['04.030.001', '4.03'],
  ['10.40', '10.40'],
  ['', null],
  [null, null],
])('firmwareOf(%s)', (text, expected) => {
  expect(firmwareOf(text)).toBe(expected);
});

describe('validadores', () => {
  const detail = {
    id: 'g1',
    title: 'Demo',
    titleId: 'CUSA00001',
    contentId: null,
    version: '1.00',
    newestVersion: '1.04',
    platform: 'ps4',
    format: 'pkg',
    sizeBytes: 10,
    coverPath: null,
    coverRatio: null,
    backdropPath: null,
    description: 'Una demo.',
    genres: ['Acción'],
    year: 2024,
    score: 80,
    developer: null,
    minFirmware: '10.40',
    screenshots: ['/api/v1/games/g1/media/m1?exp=1&sig=a'],
    trailerPath: '/api/v1/games/g1/trailer?exp=1&sig=a',
    integrity: 'unverified',
    addedAt: '2026-01-01T00:00:00.000Z',
    notes: '',
    fileName: 'demo.pkg',
    sha256: null,
    downloadPath: '/api/v1/games/g1/download',
    livePath: '/api/v1/live/1/firma/g1.pkg',
    addons: [
      {
        id: 'a1',
        kind: 'update',
        title: 'Demo',
        version: '1.04',
        sizeBytes: 5,
        sha256: 'a'.repeat(64),
        integrity: 'verified',
        minFirmware: null,
        downloadPath: '/api/v1/addons/a1/download',
        livePath: null,
      },
    ],
  };

  it('acepta una ficha correcta y descarta campos desconocidos', () => {
    expect(parseGameDetail({ ...detail, extra: true })).toEqual(detail);
  });

  it('entiende a un servidor anterior a las descripciones y capturas', () => {
    const added = 'backdropPath description genres year score developer screenshots'.split(' ');
    const old = Object.fromEntries(Object.entries(detail).filter(([key]) => !added.includes(key)));
    expect(parseGameDetail(old)).toMatchObject({ description: '', genres: [], screenshots: [] });
  });

  it('entiende a un servidor que no dice el firmware', () => {
    const [addon] = detail.addons;
    const old = {
      ...detail,
      minFirmware: undefined,
      addons: [{ ...addon, minFirmware: undefined }],
    };
    const parsed = parseGameDetail(old);
    expect([parsed.minFirmware, parsed.addons[0]?.minFirmware]).toEqual([null, null]);
  });

  it('valida los favoritos', () => {
    expect(parseFavoriteIds({ ids: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(() => parseFavoriteIds({ ids: [1] })).toThrow(ContractError);
  });

  it('no acepta ficheros de un juego fuera de su carpeta', () => {
    const file = (path: string) => ({ name: 'PPSA1', total: 1, files: [{ path, sizeBytes: 1 }] });
    expect(parseGameFiles(file('sce_sys/param.json')).files).toHaveLength(1);
    for (const path of ['../x', '/x', 'a//b', 'a/../b', 'a\\b', '']) {
      expect(() => parseGameFiles(file(path)), path).toThrow(ContractError);
    }
    expect(() => parseGameFiles({ ...file('a'), name: '../homebrew' })).toThrow(ContractError);
  });

  it('valida la portada de Descubrir', () => {
    const row = { id: 'recent', title: 'Añadidos hace poco', items: [detail] };
    expect(parseDiscover({ featured: [detail], rows: [row] }).rows[0]?.items).toHaveLength(1);
    expect(() => parseDiscover({ featured: [], rows: [{ ...row, items: [{}] }] })).toThrow(
      'rows[0].items[0].id',
    );
  });

  it.each([
    ['captura en otro host', { screenshots: ['https://malo.example/x.jpg'] }],
    ['tamaño negativo', { sizeBytes: -1 }],
    ['plataforma desconocida', { platform: 'ps3' }],
    ['descarga en otro host', { downloadPath: 'https://malo.example/x' }],
    ['descarga con host implícito', { downloadPath: '//malo.example/x' }],
    ['hash mal formado', { sha256: 'abc' }],
  ])('rechaza %s', (_name, change) => {
    expect(() => parseGameDetail({ ...detail, ...change })).toThrow(ContractError);
  });

  it('indica qué elemento de la página es incorrecto', () => {
    const page = { items: [detail, {}], page: 1, pageSize: 2, total: 2, totalPages: 1 };
    expect(() => parseGamePage(page)).toThrow('items[1].id');
  });
});
