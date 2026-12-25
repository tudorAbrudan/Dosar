import * as FileSystem from 'expo-file-system/legacy';
import type { Document } from '@/types';
import {
  interpretCodes,
  mergeCodes,
  readAddedCarPage,
  readDocumentCodes,
  typeWithAddedPage,
  vehicleOfPolicy,
  withCodes,
} from '@/services/documentCodes';

const mockRead = jest.fn();
const mockRender = jest.fn(
  async (_uri: string, page: number, _scale: number) => `file:///tmp/p${page}.jpg`
);
const mockPages = jest.fn(async () => 8);
jest.mock('@/modules/barcode-reader/src', () => ({
  readCodesFromImage: (uri: string) => mockRead(uri),
}));
jest.mock('@/modules/pdf-renderer/src', () => ({
  getPdfPageCount: () => mockPages(),
  renderPdfPage: (uri: string, page: number, scale: number) => mockRender(uri, page, scale),
}));

const QR = JSON.stringify({
  p1: 'CARTE VERDE',
  p3: { p31: '14-11-2026', p32: '13-11-2027' },
  p4: { p43: 'PD031592560' },
  p5: 'CJ10ABC',
  p6: 'WF0UXXGAJU8G67189',
  p13: 'Grawe România',
  qrv: 'v1.2025',
});

describe('codurile de pe actele mașinii', () => {
  it('QR-ul poliței și codul de bare al CIV-ului; celelalte se ignoră', () => {
    const codes = interpretCodes([
      { isQr: true, text: 'https://example.com' },
      { isQr: false, text: '5941234567890' },
      { isQr: false, text: ' t281481 ' },
      { isQr: true, text: QR },
    ]);
    expect(codes.civSeries).toBe('T281481');
    expect(codes.policy?.validFrom).toBe('2026-11-14');
    // Seria CIV e doar în codul de bare, nu într-un QR oarecare.
    expect(interpretCodes([{ isQr: true, text: 'T281481' }])).toEqual({});
  });

  it('la RCA, codul bate ce s-a citit din text; ce nu e în cod rămâne', () => {
    const codes = interpretCodes([{ isQr: true, text: QR }]);
    const read = {
      metadata: { valid_from: '05.11.2026', prima: '850.00' },
      issue_date: '2026-11-05',
      expiry_date: '2026-11-14',
    };
    expect(withCodes('rca', read, codes)).toEqual({
      metadata: {
        valid_from: '14.11.2026',
        prima: '850.00',
        policy_number: 'PD031592560',
        insurer: 'GRAWE',
        plate: 'CJ-10-ABC',
      },
      issue_date: '2026-11-05',
      expiry_date: '2027-11-13',
    });
    expect(withCodes('casco', read, codes)).toBe(read);
  });

  it('seria CIV doar la cartea auto', () => {
    const codes = { civSeries: 'T281481' };
    expect(withCodes('carte_auto', { metadata: {} }, codes).metadata).toEqual({
      serie_civ: 'T281481',
    });
    expect(withCodes('factura', { metadata: {} }, codes).metadata).toEqual({});
  });

  it('mai multe pagini: primul cod găsit din fiecare fel', () => {
    expect(mergeCodes([{}, { civSeries: 'A111111' }, { civSeries: 'B222222' }])).toEqual({
      policy: undefined,
      civSeries: 'A111111',
    });
  });

  it('mașina poliței, după serie sau număr; altfel niciuna', () => {
    const policy = interpretCodes([{ isQr: true, text: QR }]).policy!;
    const vehicles = [{ id: 'a', plate_number: 'B 1 XYZ' }, { id: 'b' }, { id: 'c' }];
    const none = new Map();
    expect(vehicleOfPolicy(policy, vehicles, none)).toBeUndefined();
    expect(vehicleOfPolicy(policy, vehicles, new Map([['b', { vin: 'WF0UXXGAJU8G67189' }]]))).toBe(
      'b'
    );
    expect(vehicleOfPolicy(policy, vehicles, new Map([['c', { plate: 'CJ-10-ABC' }]]))).toBe('c');
    expect(vehicleOfPolicy(policy, [{ id: 'd', plate_number: 'cj 10 abc' }], none)).toBe('d');
  });
});

describe('pagină adăugată la un document salvat', () => {
  it('tipul ales rămâne; se ghicește doar la „Altele"', () => {
    const codes = interpretCodes([{ isQr: true, text: QR }]);
    const conditions = 'Condiții de asigurare CASCO\nAsigurătorul despăgubește';
    // Poza Cărții Verzi pusă la talon nu face din talon o poliță.
    expect(typeWithAddedPage('talon', { text: '', codes })).toBe('talon');
    expect(typeWithAddedPage('rca', { text: conditions, codes: {} })).toBe('rca');
    expect(typeWithAddedPage('garantie', { text: conditions, codes: {} })).toBe('garantie');
    expect(typeWithAddedPage('altul', { text: '', codes })).toBe('rca');
    expect(typeWithAddedPage('altul', { text: conditions, codes: {} })).toBe('casco');
    expect(typeWithAddedPage('altul', { text: 'text oarecare', codes: {} })).toBe('altul');
  });

  const saved = {
    id: 'd',
    type: 'rca',
    main_orientation_locked: false,
    created_at: '',
    issue_date: '2026-11-05',
    expiry_date: '2026-11-14',
    metadata: { insurer: 'Scris de om', valid_from: '05.11.2026', prima: '' },
  } as unknown as Document;

  it('Cartea Verde corectează perioada; fără cod, datele din fișă rămân', () => {
    const text = 'Data emiterii: 01.01.2020\nPrima totală: 850.00\nPână la 01.01.2030';
    const codes = interpretCodes([{ isQr: true, text: QR }]);
    expect(readAddedCarPage(saved, 'rca', { text, layoutText: '', codes })).toMatchObject({
      issue_date: '2026-11-05',
      expiry_date: '2027-11-13',
      metadata: { valid_from: '14.11.2026', plate: 'CJ-10-ABC' },
    });
    expect(readAddedCarPage(saved, 'rca', { text, layoutText: '', codes: {} })).toMatchObject({
      issue_date: '2026-11-05',
      expiry_date: '2026-11-14',
      metadata: { insurer: 'Scris de om', valid_from: '05.11.2026', prima: '850.00' },
    });
  });

  it('talon: ITP-ul citit acum e „de verificat"; cel confirmat rămâne confirmat', () => {
    const talon = { ...saved, type: 'talon', metadata: {}, expiry_date: undefined } as Document;
    const page = {
      text: 'Data următoarei inspecții\n02.12.2027',
      layoutText: '',
      codes: {},
    };
    expect(readAddedCarPage(talon, 'talon', page)).toMatchObject({
      expiry_date: '2027-12-02',
      metadata: { itp_needs_review: '1' },
    });
    const confirmed = { ...talon, expiry_date: '2027-05-01' };
    const read = readAddedCarPage(confirmed, 'talon', page);
    expect(read.expiry_date).toBe('2027-05-01');
    expect(read.metadata).not.toHaveProperty('itp_needs_review');
  });
});

describe('citirea dintr-un fișier', () => {
  beforeEach(() => {
    mockRead.mockReset().mockResolvedValue([]);
    mockRender.mockClear();
    mockPages.mockClear();
  });

  it('poză: codul se citește direct din ea', async () => {
    mockRead.mockResolvedValue([{ isQr: true, text: QR }]);
    const codes = await readDocumentCodes('documents/a.jpg');
    expect(codes.policy?.plate).toBe('CJ10ABC');
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockRender).not.toHaveBeenCalled();
  });

  it('PDF: se oprește la prima pagină cu Carte Verde', async () => {
    mockRead.mockResolvedValueOnce([]).mockResolvedValueOnce([{ isQr: true, text: QR }]);
    expect((await readDocumentCodes('documents/a.pdf')).policy).toBeDefined();
    expect(mockRender).toHaveBeenCalledTimes(2);
  });

  it('PDF: codul citit nu se pierde dacă imaginea temporară nu se poate șterge', async () => {
    const info = jest.spyOn(FileSystem, 'getInfoAsync');
    info.mockRejectedValueOnce(new Error('nu se poate'));
    mockRead.mockResolvedValueOnce([{ isQr: true, text: QR }]);
    expect((await readDocumentCodes('documents/a.pdf')).policy).toBeDefined();
    expect(info).toHaveBeenCalledWith('file:///tmp/p0.jpg');
  });

  it('PDF fără cod: doar primele 5 pagini', async () => {
    expect(await readDocumentCodes('documents/a.pdf')).toEqual({});
    expect(mockRender).toHaveBeenCalledTimes(5);
  });

  it('un fișier care nu se poate citi nu oprește adăugarea documentului', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockRead.mockRejectedValue(new Error('stricat'));
    expect(await readDocumentCodes('documents/a.jpg')).toEqual({});
  });
});
