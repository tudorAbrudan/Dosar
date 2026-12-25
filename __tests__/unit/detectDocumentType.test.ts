import { detectDocumentType } from '@/services/ocr';

// Regresie 2026-07: talonul real scrie „CERTIFICATUL DE ÎNMATRICULARE" (cu articol),
// dar regex-ul cerea `certificat de` lipit → talonul cădea pe „Altele" (mai ales pe
// model local, care n-are vision și lucrează doar pe textul OCR).
describe('detectDocumentType — talon', () => {
  it('detectează talonul din „certificatul de înmatriculare" (formă articulată)', () => {
    const ocr = 'ANEXA LA CERTIFICATUL DE ÎNMATRICULARE\nNr. C01018964J\nCJ-14-MXY';
    expect(detectDocumentType(ocr)).toBe('talon');
  });

  it('detectează și fără diacritice (î pierdut la OCR)', () => {
    expect(detectDocumentType('CERTIFICATUL DE INMATRICULARE')).toBe('talon');
  });

  it('detectează forma ne-articulată „certificat de înmatriculare"', () => {
    expect(detectDocumentType('Certificat de înmatriculare seria X')).toBe('talon');
  });

  it('detectează cuvântul colocvial „talon"', () => {
    expect(detectDocumentType('Talon auto Dacia Duster')).toBe('talon');
  });

  it('nu confundă talonul cu ITP deși conține „INSPECȚII TEHNICE PERIODICE"', () => {
    // Panoul-anexă al talonului listează inspecțiile tehnice (plural) — nu trebuie
    // să declanșeze tipul „itp" (care cere „inspecție tehnică", singular).
    const ocr =
      'CERTIFICATUL DE ÎNMATRICULARE\nINSPECȚII TEHNICE PERIODICE\nAUTOTURISM M1\n08.12.2024';
    expect(detectDocumentType(ocr)).toBe('talon');
  });

  it('întoarce null pe text fără semnale de tip', () => {
    expect(detectDocumentType('lorem ipsum dolor sit amet')).toBeNull();
  });
});

// Regresie 2026-12-25: regula de imagistică găsea „ct” în „factură” / „contract”, iar
// „descriere” e o coloană obișnuită → facturi și polițe clasate ca documente medicale
// (deci excluse din asistent și din partajare).
describe('detectDocumentType — acte obișnuite care conțin „descriere” sau „concluzie”', () => {
  const strip = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  it.each([
    ['factura', 'FACTURĂ\nSeria ABC nr. 1002\nDescriere Cantitate Preț\nTotal de plată 59,50 lei'],
    [
      'factura',
      'FACTURĂ\nCt. bancar RO00\nDescriere: ecografie abdominală\nTVA 0\nTotal 250,00 lei',
    ],
    ['rca', 'CONTRACT DE ASIGURARE RCA\nDescrierea vehiculului: autoturism M1'],
    ['casco', 'POLIȚĂ CASCO\nContract nr. 1\nDescrierea avariilor existente: zgârietură'],
    ['garantie', 'CERTIFICAT DE GARANȚIE\nProdus: mașină de spălat\nDescrierea defectului'],
    [
      'contract',
      'CONTRACT DE PRESTĂRI SERVICII\nNr. 10\nDescrierea serviciilor: mentenanță lunară',
    ],
    ['imagistica', 'EXAMEN CT TORACIC NATIV\nDescriere: fără modificări\nConcluzie: normal'],
    ['imagistica', 'Rezonanță RMN genunchi\nConcluzii: aspect normal'],
    ['imagistica', 'Ecografie abdominală\nDescriere: ficat omogen\nMedic radiolog'],
    ['analize_medicale', 'Hemoglobină 14,1 g/dL\nInterval biologic de referință 12 - 16'],
    ['analize_medicale', 'TSH 2,5 uUI/mL\nValori de referință 0,4 - 4'],
  ])('%s', (type, text) => {
    expect(detectDocumentType(text)).toBe(type);
    expect(detectDocumentType(strip(text))).toBe(type);
    expect(detectDocumentType(text.toUpperCase())).toBe(type);
  });
});
