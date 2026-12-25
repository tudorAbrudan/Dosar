import { datesFor, extractFieldsForType } from '@/services/ocrExtractors';
import { greenCardFields, parseGreenCard } from '@/services/ocr/greenCard';

// Structura a două coduri reale (aceleași ca în testele Asigra), cu datele personale înlocuite.
const GROUPAMA = `{"p1": "CARTE VERDE INTERNATIONALA DE ASIGURARE PENTRU AUTOVEHICULE",
"p2": "BAAR", "p3": {"p31": "12-06-2026", "p32": "11-06-2027"},
"p4": {"p41": "RO", "p42": "19/A19", "p43": "PD031592560"}, "p5": "", "p6": "WF0KXXGCBKCE03121",
"p7": "", "p8": "A", "p9": "FORD", "p12": "POPESCU ION ALIN, Loc. EXEMPLU",
"p13": " Groupama Asigurări S.A., Str. Exemplu nr. 45", "p19": "+0740000000", "p21": [], "qrv": "v1.2025" }`;
const AXERIA =
  '{"p1":"CARTE VERDE INTERNATIONALA DE ASIGURARE PENTRU AUTOVEHICULE","p3":{"p31":"14-11-2026","p32":"13-11-2027"},' +
  '"p4":{"p41":"RO","p42":"31/N31","p43":"RO"},"p5":"NT11GFW","p6":"WF0UXXGAJU8G67189","p7":null,"p9":"Ford",' +
  '"p12":"Ionescu Maria","p13":"AXERIA IARD SA LYON,Bd. Exemplu","p21":[{"p211":"Andrei","p213":"1900101400012"}],"qrv":"v1.2025"}';

describe('codul QR al Cărții Verzi', () => {
  it('Groupama: valabilitate, poliță, VIN; fără număr', () => {
    expect(parseGreenCard(GROUPAMA)).toEqual({
      validFrom: '2026-06-12',
      validTo: '2027-06-11',
      policyNumber: 'PD031592560',
      insurer: 'GROUPAMA',
      vin: 'WF0KXXGCBKCE03121',
      make: 'FORD',
    });
  });

  it('Axeria: „RO" în loc de număr de poliță se aruncă', () => {
    const card = parseGreenCard(AXERIA)!;
    expect(card.policyNumber).toBeUndefined();
    expect(greenCardFields(card)).toEqual({
      insurer: 'AXERIA',
      plate: 'NT-11-GFW',
      valid_from: '14.11.2026',
      marca_model: 'Ford',
    });
  });

  it('numele, telefonul și CNP-urile din cod nu ajung în fișă', () => {
    for (const raw of [GROUPAMA, AXERIA]) {
      const card = parseGreenCard(raw)!;
      expect(JSON.stringify([card, greenCardFields(card)])).not.toMatch(
        /POPESCU|Ionescu|0740000000|1900101400012|Andrei/
      );
    }
  });

  it('BOM la început și rânduri noi în valori', () => {
    const raw = `\uFEFF${AXERIA.replace('Ford', 'Ford\nFocus')}`;
    expect(parseGreenCard(raw)?.make).toBe('Ford Focus');
  });

  it('dată imposibilă: lipsește, restul rămâne', () => {
    const card = parseGreenCard(AXERIA.replace('14-11-2026', '31-02-2026'))!;
    expect(card.validFrom).toBeUndefined();
    expect(card.validTo).toBe('2027-11-13');
  });

  it.each([
    ['https://example.com/x'],
    ['{"a":1}'],
    ['[]'],
    ['123'],
    [AXERIA.replace('v1.2025', 'v2.0')],
    [AXERIA.replace(/CARTE VERDE[^"]*/, 'ALT DOCUMENT')],
  ])('alt cod nu e o poliță: %.30s', raw => expect(parseGreenCard(raw)).toBeNull());
});

describe('polița RCA fără cod QR', () => {
  const POLITA = `POLIȚĂ DE ASIGURARE RCA
Data emiterii: 05.11.2026
Valabilitate contract
De la 14.11.2026
Până la 13.11.2027`;

  it('începutul valabilității nu e data emiterii', () => {
    const { metadata, issue_date, expiry_date } = extractFieldsForType('rca', POLITA);
    expect(metadata.valid_from).toBe('14.11.2026');
    expect(issue_date).toBe('2026-11-05');
    expect(expiry_date).toBe('2027-11-13');
  });

  it('perioada se recunoaște și când etichetele sunt departe de date (6 luni, sfârșit de lună)', () => {
    const { metadata, expiry_date } = extractFieldsForType(
      'rca',
      'RCA\nValabil de la / până la / Data emiterii\n30.06.2026\n01.07.2026\n31.12.2026'
    );
    expect(metadata.valid_from).toBe('01.07.2026');
    expect(expiry_date).toBe('2026-12-31');
  });

  it('fără început citit, câmpul rămâne gol, nu cu data emiterii', () => {
    const result = extractFieldsForType(
      'rca',
      'RCA\nData emiterii: 05.11.2026\nPână la 13.11.2027'
    );
    expect(result.metadata.valid_from).toBeUndefined();
    expect(result.issue_date).toBe('2026-11-05');
  });

  it('datele ghicite din text nu se folosesc la actele mașinii', () => {
    const guessed = { issue_date: '2026-11-14', expiry_date: '2027-12-02' };
    for (const type of ['rca', 'talon', 'carte_auto']) {
      expect(datesFor(type, { metadata: {} }, guessed)).toEqual({});
    }
    expect(datesFor('garantie', { metadata: {} }, guessed)).toEqual(guessed);
    // Tip fără expirare: nici ghicită, nici citită.
    expect(datesFor('certificat_nastere', { metadata: {} }, guessed).expiry_date).toBeUndefined();
  });
});
