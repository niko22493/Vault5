import { describe, expect, it } from 'vitest';
import { ContractError, parseGameDetail, parseGamePage, parseServerAddress } from './index.ts';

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

describe('validadores', () => {
  const detail = {
    id: 'g1',
    title: 'Demo',
    titleId: 'CUSA00001',
    contentId: null,
    version: '1.00',
    platform: 'ps4',
    sizeBytes: 10,
    coverPath: null,
    integrity: 'unverified',
    addedAt: '2026-01-01T00:00:00.000Z',
    notes: '',
    fileName: 'demo.pkg',
    sha256: null,
    downloadPath: '/api/v1/games/g1/download',
  };

  it('acepta una ficha correcta y descarta campos desconocidos', () => {
    expect(parseGameDetail({ ...detail, extra: true })).toEqual(detail);
  });

  it.each([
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
