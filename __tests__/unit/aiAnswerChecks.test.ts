/** Ce întoarce AI-ul se verifică cu documentul înainte să ajungă în fișă. */
import { sendAiRequest, sendAiRequestWithImage } from '@/services/aiProvider';
import { classifyDocument } from '@/services/aiClassifier';
import { mapOcrWithAi } from '@/services/aiOcrMapper';
import { parseItpRows } from '@/services/itpStamp';
import { impossibleFields } from '@/services/ocr/certificate';
import { isValidCnp, findCnp } from '@/services/ocr/cnp';
import { dropUngrounded, isDateInText, isExpiryFromText } from '@/services/ocr/grounding';
import { itpTableRegion } from '@/services/ocr/itpRegion';
import { readMrz } from '@/services/ocr/mrz';
import { extractPlateNumber } from '@/services/ocr/plate';
import { reconcileWithText } from '@/services/ocr/reconcile';
import type { TextBlock } from '@react-native-ml-kit/text-recognition';
import readings from '../fixtures/mlkit/readings.json';

jest.mock('@/services/aiProvider', () => ({
  sendAiRequest: jest.fn(),
  sendAiRequestWithImage: jest.fn(),
}));

const answer = (json: unknown) =>
  (sendAiRequest as jest.Mock).mockResolvedValueOnce(JSON.stringify(json));
const NO_ENTITIES = {
  persons: [],
  vehicles: [],
  properties: [],
  cards: [],
  animals: [],
  companies: [],
};
const talon = readings['talon-drept'];

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-27T12:00:00Z') });
  jest.clearAllMocks();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('tipul', () => {
  it('talonul nu se mai întreabă: AI-ul îl lua drept ITP', async () => {
    const result = await classifyDocument(talon.text, 'IMG');
    expect(result).toMatchObject({ type: 'talon', confidence: 1 });
    expect(sendAiRequest).not.toHaveBeenCalled();
    expect(sendAiRequestWithImage).not.toHaveBeenCalled();
  });

  it('un tip care nu e printre candidați se întreabă mai departe', async () => {
    answer({ type: 'factura', confidence: 0.9 });
    expect((await classifyDocument(talon.text, undefined, ['factura', 'rca'])).type).toBe(
      'factura'
    );
  });

  it('completarea automată corectează tipul și valorile copiate din exemple', async () => {
    answer({
      documentType: 'itp',
      fields: { an_fabricatie: '2020', masa_max_kg: '1490', vin: 'UUIHSDAG5N1234567' },
      expiryDate: '2023-10-10',
    });
    const result = await mapOcrWithAi(talon.layout, NO_ENTITIES, undefined, talon.text);
    expect(result.documentType).toBe('talon');
    expect(result.fields).toMatchObject({
      an_fabricatie: '2016',
      masa_max_kg: '1875',
      vin: 'UU1HSDAG5N1234567',
    });
    // 10.10.2023 e data tipărită, trecută: AI-ul n-a văzut ștampila.
    expect(result.expiryDate).toBeUndefined();
  });
});

describe('o valoare care nu e în document se aruncă', () => {
  it('numerele inventate sau copiate din exemplu; textul fără cifre rămâne', () => {
    expect(
      dropUngrounded(
        {
          policy_number: 'RO32V32LM1100745021',
          prima: '1234.56',
          insurer: 'Grawe',
          valid_from: '14.11.2026',
          due_date: '15.04.2024',
          plate: 'CJ 10 ABC',
        },
        readings.rca.text
      )
    ).toEqual({
      prima: '1234.56',
      insurer: 'Grawe',
      valid_from: '14.11.2026',
      plate: 'CJ 10 ABC',
    });
  });

  it('scrierile diferite ale aceleiași valori rămân', () => {
    const text = 'Seria RX nr 123456, CNP 1850928120009, total 250 lei, 15 martie 2026, 03 MAR 32';
    const fields = {
      series: 'RX 123456',
      birth_date: '28.09.1985',
      amount: '250.00',
      due_date: '15.03.2026',
    };
    expect(dropUngrounded(fields, text)).toEqual(fields);
    expect(isDateInText('2032-03-03', text)).toBe(true);
    expect(isDateInText('2026-03-16', text)).toBe(false);
  });
});

describe('expirarea calculată de AI', () => {
  it('rămâne dacă pornește de la o dată din document', () => {
    const text = 'Data achiziției: 10.10.2026\nGaranție: 24 luni';
    expect(isExpiryFromText('2028-10-10', text)).toBe(true);
    expect(isExpiryFromText('2028-10-09', text)).toBe(true);
    expect(isExpiryFromText('2026-11-09', text)).toBe(true);
    expect(isExpiryFromText('2028-04-15', text)).toBe(false);
    expect(isExpiryFromText('2027-02-28', 'Valabil 6 luni de la 01.09.2026')).toBe(true);
  });
});

describe('ștampila ITP', () => {
  const rows = (...list: unknown[]) => parseItpRows(JSON.stringify({ rows: list }));

  it('ultimul rând, doar dacă e citit sigur', () => {
    const printed = { date: '08.12.2024', handwritten: false, sure: true };
    expect(rows(printed, { date: '06.06.27', handwritten: true, sure: true })).toBe('2027-06-06');
    expect(rows(printed, { date: '06.06.27', handwritten: true, sure: false })).toBeUndefined();
    expect(rows({ date: '31.02.27', sure: true })).toBeUndefined();
    expect(rows()).toBeUndefined();
    expect(parseItpRows('nu e JSON')).toBeUndefined();
  });

  it('data altei rubrici nu trece drept ITP', () => {
    const itp = (expiryDate: string) =>
      reconcileWithText('talon', [talon.text], { fields: {}, expiryDate }).expiryDate;
    expect(itp('2021-04-20')).toBeUndefined();
    expect(itp('2016-03-15')).toBeUndefined();
    expect(itp('2023-10-10')).toBeUndefined();
    expect(itp('2027-06-06')).toBe('2027-06-06');
    // O ștampilă expirată, dar citită (nu e tipărită nicăieri), e o informație bună.
    expect(itp('2026-06-06')).toBe('2026-06-06');
  });

  it('tabelul se găsește după titlu, oricum ar fi citit, și rămâne în poză', () => {
    const block = (text: string, left: number, top: number, width: number, height: number) =>
      ({ lines: [{ text, frame: { left, top, width, height } }] }) as unknown as TextBlock;
    const image = { width: 1400, height: 744 };
    for (const title of ['INSPECTII TEHNICE PERIODICE', '888 INSPECTIETEHNICE PERIODICE']) {
      const region = itpTableRegion([block(title, 1060, 143, 202, 13)], image);
      expect(region).toEqual({ originX: 898, originY: 92, width: 501, height: 636 });
    }
    expect(itpTableRegion([block('D.1 DACIA', 0, 0, 100, 13)], image)).toBeNull();
    expect(
      itpTableRegion([block('INSPECTII TEHNICE PERIODICE', 1060, 700, 202, 13)], image)
    ).toBeNull();
  });
});

describe('fișe salvate cu valori imposibile', () => {
  it('serie cu I, masa proprie drept masă maximă, an de după prima înmatriculare', () => {
    const wrong = { vin: 'UUIHSDAG5N1234567', masa_max_kg: '1490', an_fabricatie: '2020' };
    expect(impossibleFields('talon', wrong, talon.layout).sort()).toEqual(
      Object.keys(wrong).sort()
    );
  });

  it('valori posibile, chiar diferite de talon: rămân ale omului', () => {
    const edited = { vin: 'UU1HSDAG5N7654321', masa_max_kg: '1900', an_fabricatie: '2015' };
    expect(impossibleFields('talon', edited, talon.layout)).toEqual([]);
    expect(impossibleFields('rca', { vin: 'IOQ' }, talon.layout)).toEqual([]);
  });
});

describe('coduri cu cifră de control', () => {
  it('CNP: rupt de OCR se reface, greșit nu se întoarce', () => {
    expect(findCnp('CNP 18509281 20009')).toBe('1850928120009');
    expect(findCnp('CNP 1850928120008')).toBeUndefined();
    expect(isValidCnp('0850928120009')).toBe(false);
  });

  it('MRZ: o cifră greșită la naștere sau la expirare îl anulează', () => {
    const id = 'IDROUPOPESCU<<ION<ANDREI<<<<<\nCJ123456<2ROU8509288M310928111200097';
    expect(readMrz(id)).toMatchObject({
      kind: 'id',
      number: 'CJ123456',
      expiryDate: '2031-09-28',
      cnp: '1850928120009',
    });
    expect(readMrz(id.replace('M3109281', 'M3109381'))).toBeNull();
    expect(readMrz('Factură nr. 123456')).toBeNull();
  });

  it('numărul de înmatriculare are județ real', () => {
    expect(extractPlateNumber('Str. Exemplu NR 15 BLA, auto B 123 ABC')).toBe('B-123-ABC');
    expect(extractPlateNumber('P.2 80 KWH, NR 123 DIN')).toBeUndefined();
  });
});
