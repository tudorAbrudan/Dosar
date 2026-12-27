import { extractFieldsForType } from '@/services/ocrExtractors';
import { completeCertificateFields, readCertificateCodes } from '@/services/ocr/certificate';
import { reconcileWithText } from '@/services/ocr/reconcile';

const reconcile = (type: string, text: string, fields: Record<string, string>) =>
  reconcileWithText(type, [text], { fields }).fields;

/**
 * Talon nou, cum îl citește OCR-ul (date inventate, greșeli reale): „В" chirilic la rubrica B, I fără
 * literă, I.1 citit „1.1", „S.1 4" lipit, „M1" citit „MI", iar numărul certificatului jos.
 */
const TALON_NOU = `A CJ-10-ABC
J AUTOVEHICUL SPECIAL MI
D.1 VOLKSWAGEN
D.2 7J0 ACX
D.3 CALIFORNIA
E
WV2ZZZ7HZKH0I2O45
K el3*2007/46*1273*04
C.2 C.2.1 POPESCU
C.2.2 ION
C.2.3 Str. EXEMPLU Nr. 5 com
В 28.02.2019
18.12.2025
F.1 3500
P.1 2287
P.3 MOTORINA
1.1 19.12.2025
G 2141
P.2 110
Q
R ALBASTRU
S.14
V.7 NEDC:192
S.2
V.10-
z SRPCIV Cluj
FILTRU DE PARTICULE
Numărul certificatului: C01234567J
LA CERTIFICATUL DE INMATRICULARE
C01234567J
CJ-10-ABC
Data urmatoarel
inspectil tehnice
02.12.2027`;

/** Talon vechi: seria CIV la rubrica Y; codurile și valorile pe același rând, pe coloane. */
const TALON_VECHI = `A B 101 XYZ\tB 15.03.2016\tH -
D.1 DACIA\tI 15.03.2016\tI.1 20.04.2021
D.2 SD\tF.1 1875\tG 1490
D.3 DUSTER\tP.1 1461\tP.2 80
E UU1HSDAG5N1234567\tP.3 MOTORINA\tQ
J AUTOTURISM M1\tR GRI\tS.1 5
Y K123456\tZ SRPCIV Bucuresti`;

// Data ITP tipărită contează doar cât n-a trecut.
beforeAll(() => {
  jest.useFakeTimers({ now: new Date('2026-12-27T12:00:00Z') });
});
afterAll(() => {
  jest.useRealTimers();
});

describe('rubricile talonului', () => {
  it('talon nou: fiecare valoare de la codul ei, cu greșelile OCR', () => {
    expect(readCertificateCodes(TALON_NOU)).toEqual({
      plate: 'CJ-10-ABC',
      firstRegistration: '2019-02-28',
      issuedOn: '2025-12-19',
      brand: 'VOLKSWAGEN',
      model: 'CALIFORNIA',
      vin: 'WV2ZZZ7HZKH012045',
      maxMass: '3500',
      serviceMass: '2141',
      category: 'M1',
      approval: 'e13*2007/46*1273*04',
      engineCc: '2287',
      powerKw: '110',
      fuel: 'MOTORINA',
      color: 'ALBASTRU',
      seats: '4',
    });
  });

  it('numărul certificatului („C01234567J") nu e seria CIV', () => {
    expect(readCertificateCodes(TALON_NOU).civSeries).toBeUndefined();
  });

  it('talon vechi: seria CIV de la Y, masa maximă de la F.1 (nu G)', () => {
    const { metadata, issue_date } = extractFieldsForType('talon', TALON_VECHI);
    expect(metadata).toEqual({
      plate: 'B-101-XYZ',
      marca: 'DACIA',
      model: 'DUSTER',
      vin: 'UU1HSDAG5N1234567',
      category: 'M1',
      an_fabricatie: '2016',
      data_prima_inmatriculare: '15.03.2016',
      combustibil: 'Motorină',
      cilindree_cm3: '1461',
      putere_kw: '80',
      masa_max_kg: '1875',
      nr_locuri: '5',
      culoare: 'Gri',
      serie_civ: 'K123456',
    });
    expect(issue_date).toBe('2021-04-20');
  });

  it('coloane unite cu un singur spațiu: valoarea se oprește la codul următor', () => {
    const codes = readCertificateCodes(
      'A CJ-10-ABC B 28.02.2019 H\nD.1 BMW F.1 2100 G 1575\nD.3 G 310 R P.1 1995 P.2 110\nR NEGRU S.1 5'
    );
    expect(codes).toMatchObject({
      brand: 'BMW',
      model: 'G 310 R',
      maxMass: '2100',
      serviceMass: '1575',
      color: 'NEGRU',
      seats: '5',
    });
  });

  it('textul așezat pe rânduri completează ce textul brut a despărțit', () => {
    const raw = 'P.1\nF.1\nG\n1461\n1875\n1490';
    // Întâi codurile, apoi valorile: nu se știe care e a cui.
    expect(readCertificateCodes(raw)).toEqual({});
    expect(readCertificateCodes(raw, 'P.1 1461\nF.1 1875\nG 1490')).toEqual({
      engineCc: '1461',
      maxMass: '1875',
      serviceMass: '1490',
    });
  });

  it('ITP: data completă din tabel, nu sfârșitul lunii ei; la mai multe inspecții, ultima', () => {
    const itp = (text: string) => extractFieldsForType('talon', text).expiry_date;
    expect(itp(TALON_NOU)).toBe('2027-12-02');
    expect(itp(`${TALON_NOU}\nITP_SVC\nfm_RAR`)).toBe('2027-12-02');
    expect(itp('Data următoarei inspecții tehnice\nRAR\n10.05.2023\n11.05.2025\n09.05.2027')).toBe(
      '2027-05-09'
    );
    expect(itp('ITP 05/2027')).toBe('2027-05-31');
    // Ștampilă necitită: data emiterii de lângă tabel nu devine ITP.
    expect(itp('Data următoarei inspecții\nB 15.03.2016\nI.1 20.04.2021')).toBeUndefined();
    expect(itp('RAR\n02.12.2027')).toBeUndefined();
  });

  it('o dată din altă coloană sau ambiguă nu trece drept prima înmatriculare', () => {
    const first = (text: string) => readCertificateCodes(text).firstRegistration;
    // Rânduri amestecate de o poză înclinată (taloane salvate înainte).
    expect(first('28.02.2019 H\nB\t18.12.2025\tNR.')).toBeUndefined();
    expect(first('28.02.2019\nB\n18.12.2025')).toBeUndefined();
    expect(first('A CJ-10-ABC\nB\n28.02.2019')).toBe('2019-02-28');
    expect(first('B 18.12.2025\nI 28.02.2019')).toBeUndefined();
  });

  it('categoria pusă de OCR înaintea literei J', () => {
    expect(readCertificateCodes('AUTOVEHICUL SPECIAL MI\nJ\nD.1 BMW').category).toBe('M1');
    expect(readCertificateCodes('AUTOUTILITARA N1\nJ').category).toBe('N1');
  });

  it('numărul de pe anexă, când rubrica A e citită greșit', () => {
    expect(readCertificateCodes('A CI-10-ABC\nCJ-10-ABC').plate).toBe('CJ-10-ABC');
  });

  it('CIV: etichetele tipărite lângă cod, fără număr de înmatriculare', () => {
    const { metadata } = extractFieldsForType(
      'carte_auto',
      'Seria CIV: T281481\nD.1. Marca: CUPRA\nD.3 Denumire comercială: FORMENTOR\nF.1 Masa maximă tehnic admisibilă (kg): 2030\nG Masa vehiculului (kg): 1549\nAnul fabricației: 2023\nCJ-10-ABC'
    );
    expect(metadata).toEqual({
      marca: 'CUPRA',
      model: 'FORMENTOR',
      masa_max_kg: '2030',
      an_fabricatie: '2023',
      serie_civ: 'T281481',
    });
  });

  it('text fără rubrici: nimic inventat', () => {
    expect(readCertificateCodes('Factură nr. 123 din 12.05.2024\nTotal 1875 lei')).toEqual({});
  });
});

describe('AI-ul nu bate codul tipărit', () => {
  it('masa în serviciu (G) luată drept masă maximă se înlocuiește cu F.1', () => {
    const fields = reconcile('talon', TALON_VECHI, {
      masa_max_kg: '1490',
      data_prima_inmatriculare: '20.04.2021',
      an_fabricatie: '2010',
      model: 'SD',
    });
    expect(fields).toMatchObject({
      masa_max_kg: '1875',
      data_prima_inmatriculare: '15.03.2016',
      an_fabricatie: '2016',
      model: 'DUSTER',
    });
  });

  it('fără rubrica citită, o valoare care e sigur a alteia se aruncă', () => {
    const text = 'I 18.12.2025\nI.1 19.12.2025\nG 1490\nNumărul certificatului: C01234567J';
    expect(
      reconcile('talon', text, {
        masa_max_kg: '1490',
        data_prima_inmatriculare: '2025-12-19',
        serie_civ: 'C01234567J',
        marca: 'DACIA',
      })
    ).toEqual({ marca: 'DACIA' });
  });

  it('completează golurile și normalizează formatul', () => {
    expect(
      reconcile('talon', 'A CJ-10-ABC', {
        vin: 'WV2ZZZ7HZKHO12O45',
        serie_civ: 'k 123456',
        data_prima_inmatriculare: '2019-02-28',
        culoare: 'Gri',
      })
    ).toEqual({
      plate: 'CJ-10-ABC',
      vin: 'WV2ZZZ7HZKH012045',
      serie_civ: 'K123456',
      data_prima_inmatriculare: '28.02.2019',
      // Talonul n-are anul fabricației: se ia din prima înmatriculare.
      an_fabricatie: '2019',
      culoare: 'Gri',
    });
  });

  it('data documentului e emiterea (I.1), nu prima înmatriculare (B)', () => {
    const read = (text: string, issueDate: string) =>
      reconcileWithText('talon', [text], { fields: {}, issueDate }).issueDate;
    expect(read(TALON_VECHI, '2016-03-15')).toBe('2021-04-20');
    expect(read('B 15.03.2016', '2016-03-15')).toBeUndefined();
    expect(read('A CJ-10-ABC', '2021-04-20')).toBe('2021-04-20');
  });

  it('RCA: perioada din text bate începutul ghicit de AI', () => {
    expect(
      reconcileWithText('rca', ['', 'Emis la 05.11.2026, 14.11.2026 - 13.11.2027'], {
        fields: { valid_from: '05.11.2026', insurer: 'Grawe' },
        issueDate: '2026-11-05',
        expiryDate: '2026-11-14',
      })
    ).toEqual({
      fields: { valid_from: '14.11.2026', insurer: 'Grawe' },
      issueDate: '2026-11-05',
      expiryDate: '2027-11-13',
    });
  });

  it('alte tipuri de document rămân neatinse', () => {
    const fields = { cnp: '1', vin: 'O' };
    expect(reconcile('buletin', TALON_VECHI, fields)).toBe(fields);
  });
});

describe('talon salvat înainte', () => {
  it('golurile vin din textul citit atunci; ce a scris omul rămâne', () => {
    const fields = completeCertificateFields(
      'talon',
      { marca: 'Dacia', model: '', masa_max_kg: '1490' },
      TALON_VECHI
    );
    expect(fields).toMatchObject({
      marca: 'Dacia',
      model: 'DUSTER',
      masa_max_kg: '1875',
      serie_civ: 'K123456',
      data_prima_inmatriculare: '15.03.2016',
    });
  });

  it('o masă corectată de om, diferită de G, nu se schimbă', () => {
    expect(
      completeCertificateFields('talon', { masa_max_kg: '1900' }, TALON_VECHI).masa_max_kg
    ).toBe('1900');
  });
});
