/**
 * Acte trecute prin OCR-ul real (ML Kit, în simulator), cu date inventate: fixtura păstrează greșelile
 * lui (diacritice schimbate, „19.07.20 16", etichetele citite înaintea valorilor).
 *
 * Origine 2026-12-27: un talon scanat rămânea cu seria de șasiu, anul și masa greșite, iar AI-ul spunea
 * că e ITP. La verificare: PAD luat drept RCA, CIV și rovinieta nerecunoscute, CASCO cu expirarea în
 * prima zi, buletinul cu expirarea pusă la emitere.
 */
import { detectDocumentType } from '@/services/ocr';
import { certainDocumentType } from '@/services/ocr/certainType';
import { datesFor, extractFieldsForType } from '@/services/ocrExtractors';
import type { DocumentType } from '@/types';
import readings from '../fixtures/mlkit/readings.json';

type Sample = keyof typeof readings;
const read = (name: Sample, type: DocumentType) => {
  const { text, layout } = readings[name];
  return extractFieldsForType(type, text, layout);
};

beforeAll(() => {
  jest.useFakeTimers({ now: new Date('2026-12-27T12:00:00Z') });
});
afterAll(() => {
  jest.useRealTimers();
});

describe('tipul documentului', () => {
  it.each<[Sample, DocumentType]>([
    ['talon-drept', 'talon'],
    ['talon-inclinat', 'talon'],
    ['talon-mic', 'talon'],
    ['itp', 'itp'],
    ['rca', 'rca'],
    ['casco', 'casco'],
    ['vigneta', 'vigneta'],
    ['buletin', 'buletin'],
    ['pasaport', 'pasaport'],
    ['permis', 'permis_auto'],
    ['factura', 'factura'],
    ['pad', 'pad'],
    ['civ', 'carte_auto'],
    ['garantie', 'garantie'],
  ])('%s → %s', (name, type) => {
    expect(detectDocumentType(readings[name].text)).toBe(type);
  });

  it('talonul e sigur după rubrici, chiar dacă tabelul de inspecții îl face să pară ITP', () => {
    const text = readings['talon-drept'].text.replace(/CERTIFICATUL/g, '');
    expect(certainDocumentType(text)).toBe('talon');
    expect(certainDocumentType(readings.itp.text)).toBeNull();
    expect(certainDocumentType(readings.rca.text)).toBeNull();
  });

  it('actele pomenite într-un document nu-i dau tipul', () => {
    const type = (text: string) => detectDocumentType(text);
    expect(
      type('CONTRACT DE ÎNCHIRIERE\nPopescu Ion, identificat cu C.I. seria CJ nr. 123456')
    ).toBe('contract');
    expect(type('FACTURĂ\nDelegat: carte de identitate seria CJ\nTotal 100,00 lei')).toBe(
      'factura'
    );
    expect(type('FACTURĂ FISCALĂ\nTalon de plată\nTotal de plată 59,50 lei')).toBe('factura');
  });
});

describe('talon, în orice poziție a pozei', () => {
  it.each<Sample>([
    'talon-drept',
    'talon-perspectiva',
    'talon-inclinat',
    'talon-inclinat-invers',
    'talon-mic',
  ])('%s: fiecare rubrică la locul ei', name => {
    const { metadata, issue_date, expiry_date } = read(name, 'talon');
    expect(metadata).toMatchObject({
      marca: 'DACIA',
      model: 'DUSTER',
      vin: 'UU1HSDAG5N1234567',
      category: 'M1',
      an_fabricatie: '2016',
      data_prima_inmatriculare: '15.03.2016',
      combustibil: 'Motorină',
      cilindree_cm3: '1461',
      putere_kw: '80',
      // Nu 1395 (G) și nici 1490 („Masa proprie max.", la Observații).
      masa_max_kg: '1875',
      nr_locuri: '5',
      serie_civ: 'K123456',
    });
    expect(issue_date).toBe('2021-04-20');
    // Data tipărită a trecut: cea bună e pe ștampila de sub ea, scrisă de mână.
    expect(expiry_date).toBeUndefined();
    expect(metadata.itp_expiry_date).toBeUndefined();
  });

  it('numărul de înmatriculare: corect sau deloc', () => {
    expect(read('talon-inclinat-invers', 'talon').metadata.plate).toBe('CJ-10-ABC');
    expect(read('talon-mic', 'talon').metadata.plate).toBeUndefined();
  });

  it('anul din fișa veche, tipărită în PDF-ul exportat, nu bate rubrica B', () => {
    const text = `${readings['talon-drept'].text}\nAN FABRICAȚIE\n2020\nAn fabricație 2020`;
    const { metadata } = extractFieldsForType('talon', text, readings['talon-drept'].layout);
    expect(metadata.an_fabricatie).toBe('2016');
  });
});

describe('celelalte acte', () => {
  it('ITP: inspecția și următoarea, când etichetele sunt despărțite de date', () => {
    expect(read('itp', 'itp')).toMatchObject({
      metadata: { plate: 'CJ-10-ABC' },
      issue_date: '2026-06-06',
      expiry_date: '2028-06-06',
    });
  });

  it('RCA: numărul poliței are cifre, iar marca nu ia rândul următor', () => {
    const { metadata, expiry_date } = read('rca', 'rca');
    expect(metadata).toEqual({
      policy_number: 'RO/32/V32/LM 021100745',
      insurer: 'GRAWE',
      plate: 'CJ-10-ABC',
      marca_model: 'DACIA DUSTER',
      prima: '1234.56',
      valid_from: '14.11.2026',
    });
    expect(expiry_date).toBe('2027-11-13');
  });

  it('CASCO: expirarea e sfârșitul perioadei, nu începutul și nici ultima rată', () => {
    const result = read('casco', 'casco');
    expect(result.expiry_date).toBe('2027-02-14');
    expect(result.metadata).toMatchObject({
      valid_from: '15.02.2026',
      prima: '2450.00',
      policy_number: 'AT 400123456',
    });
    expect(datesFor('casco', { metadata: {} }, { expiry_date: '2026-11-15' })).toEqual({});
  });

  it('rovinietă și PAD: sfârșitul valabilității', () => {
    expect(read('vigneta', 'vigneta')).toMatchObject({
      metadata: { plate: 'CJ-10-ABC' },
      expiry_date: '2027-03-01',
      issue_date: '2026-03-01',
    });
    expect(read('pad', 'pad').expiry_date).toBe('2027-01-31');
  });

  it('buletin: totul din MRZ și din etichetele în trei limbi', () => {
    expect(read('buletin', 'buletin')).toEqual({
      metadata: {
        cnp: '1850928120009',
        birth_date: '28.09.1985',
        series: 'CJ 123456',
        surname: 'POPESCU',
        given_names: 'ION ANDREI',
        sex: 'M',
        citizenship: 'Română',
        place_of_birth: 'Jud.CJ Mun.Cluj-Napoca',
        address: 'Jud.CJ Mun.Cluj-Napoca, Str.Exemplu nr.15 bl.A ap.10',
        issuer: 'SPCLEP Cluj-Napoca',
      },
      issue_date: '2021-07-07',
      expiry_date: '2031-09-28',
    });
  });

  it('buletin fără MRZ citibil: numele de sub etichete', () => {
    const text = readings.buletin.text.replace(/^IDROU.*$/m, '').replace(/^CJ123456<.*$/m, '');
    expect(extractFieldsForType('buletin', text).metadata).toMatchObject({
      surname: 'POPESCU',
      given_names: 'ION ANDREI',
    });
  });

  it('pașaport: din MRZ', () => {
    expect(read('pasaport', 'pasaport')).toMatchObject({
      metadata: {
        series: '056123456',
        surname: 'POPESCU',
        given_names: 'ION ANDREI',
        nationality: 'ROU',
        birth_date: '28.09.1985',
        sex: 'M',
      },
      expiry_date: '2032-03-03',
    });
  });

  it('permis: după numărul rubricii; „DE" din titlu nu e o categorie', () => {
    expect(read('permis', 'permis_auto')).toMatchObject({
      metadata: { series: 'C01234567K', categories: 'AM, B1, B, BE', cnp: '1850928120009' },
      issue_date: '2020-03-15',
      expiry_date: '2030-03-15',
    });
  });

  describe('permis: data obținerii, din tabelul de pe verso', () => {
    const front = readings.permis.text;
    const obtained = (back: string) =>
      extractFieldsForType('permis_auto', `${front}\n\n---\n\n${back}`).metadata.obtained_on;

    it('rândul categoriei B, nu al altei categorii', () => {
      expect(
        obtained('A 01.09.2008 15.03.2030\nB1 10.06.2004 15.03.2030\nB 10.06.2005 15.03.2030')
      ).toBe('10.06.2005');
    });

    it.each<Sample>(['permis-verso', 'permis-verso-inclinat'])(
      '%s, citit de ML Kit: rândul B, și când litera lui nu s-a citit',
      name => {
        const join = (key: 'text' | 'layout') =>
          `${readings.permis[key]}\n---\n${readings[name][key]}`;
        const { metadata } = extractFieldsForType('permis_auto', join('text'), join('layout'));
        expect(metadata.obtained_on).toBe('10.06.2005');
      }
    );

    it('literele despărțite de date: doar când toate categoriile au aceeași dată', () => {
      expect(obtained('AM\nB1\nB\n10.06.2004\n10.06.2004\n15.03.2030\n15.03.2030')).toBe(
        '10.06.2004'
      );
      expect(obtained('A\nB\n01.09.2008\n10.06.2004\n15.03.2030')).toBeUndefined();
      // Categoria nouă are data cardului, cea veche alta: nu se știe care e B.
      expect(obtained('A\nB\n10.06.2004\n15.03.2020\n15.03.2030')).toBeUndefined();
      // Permis nepreschimbat: aceeași dată ca pe față.
      expect(obtained('B1\nB\n15.03.2020\n15.03.2020')).toBe('15.03.2020');
    });

    it('doar fața, chiar citită de două ori: data cardului nu e data obținerii', () => {
      expect(read('permis', 'permis_auto').metadata.obtained_on).toBeUndefined();
      expect(obtained(front)).toBeUndefined();
    });
  });

  it('CIV: valorile din coloana de lângă etichetă și seria de lângă codul de bare', () => {
    expect(read('civ', 'carte_auto').metadata).toMatchObject({
      serie_civ: 'K123456',
      marca: 'DACIA',
      masa_max_kg: '1875',
      putere_kw: '80',
      nr_locuri: '5',
      an_fabricatie: '2016',
    });
  });
});
