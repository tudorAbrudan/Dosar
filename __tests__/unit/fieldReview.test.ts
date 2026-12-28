import { applyReading, correctNote, describeReading, takeRead } from '@/services/fieldReview';

const form = (metadata: Record<string, string>, expiryDate = '', issueDate = '') => ({
  metadata,
  expiryDate,
  issueDate,
});

describe('valorile citite față de cele din fișă', () => {
  // Regresie 2026-12-27: la „Trimite documentul la AI" rămâneau în tăcere valorile vechi, greșite.
  const stored = form({ vin: 'UUIHSDAG5N1234567', an_fabricatie: '2020', marca: 'Dacia' });
  const read = {
    metadata: { vin: 'UU1HSDAG5N1234567', an_fabricatie: '2016', marca: 'DACIA', model: 'DUSTER' },
  };

  it('completează golurile și arată diferențele, fără să aleagă în locul omului', () => {
    const reading = applyReading('talon', stored, read);
    expect(reading.values.metadata).toEqual({ ...stored.metadata, model: 'DUSTER' });
    expect(reading.conflicts.map(c => [c.key, c.current, c.read])).toEqual([
      ['vin', 'UUIHSDAG5N1234567', 'UU1HSDAG5N1234567'],
      ['an_fabricatie', '2020', '2016'],
    ]);
    expect(takeRead(reading).metadata).toMatchObject({
      vin: 'UU1HSDAG5N1234567',
      an_fabricatie: '2016',
      marca: 'Dacia',
    });
  });

  it('ce a scris omul acum nu se mai întreabă, nici când a golit câmpul', () => {
    const typed = new Set(['an_fabricatie', 'model']);
    const reading = applyReading('talon', stored, read, typed);
    expect(reading.conflicts.map(c => c.key)).toEqual(['vin']);
    expect(takeRead(reading).metadata.an_fabricatie).toBe('2020');
    expect(reading.values.metadata.model ?? '').toBe('');
  });

  it('altă scriere a aceleiași valori nu e o diferență', () => {
    const same = applyReading('talon', form({ plate: 'CJ10-ABC', combustibil: 'MOTORINA' }), {
      metadata: { plate: 'CJ-10-ABC', combustibil: 'Motorină' },
    });
    expect(same.conflicts).toEqual([]);
  });

  it('talon: o ștampilă ITP mai veche nu atinge data din fișă; una mai nouă se propune', () => {
    const now = form({}, '2027-06-06');
    const older = applyReading('talon', now, { metadata: {}, expiry_date: '2024-12-08' });
    expect(older).toEqual({ values: now, conflicts: [] });
    const newer = applyReading('talon', now, { metadata: {}, expiry_date: '2029-06-05' });
    expect(newer.values.expiryDate).toBe('2027-06-06');
    expect(newer.conflicts).toMatchObject([{ label: 'Scadență ITP', read: '2029-06-05' }]);
  });

  it('un act fără expirare nu primește una', () => {
    const reading = applyReading('carte_auto', form({}), {
      metadata: {},
      expiry_date: '2030-01-01',
    });
    expect(reading.values.expiryDate).toBe('');
  });

  it('nota care repetă valorile vechi se corectează; cele scurte rămân', () => {
    const conflicts = [
      { key: 'an_fabricatie', label: '', current: '2020', read: '2016' },
      { key: 'nr_locuri', label: '', current: '5', read: '7' },
    ];
    expect(correctNote('An fabricație 2020, serie 120203, 5 locuri', conflicts)).toBe(
      'An fabricație 2016, serie 120203, 5 locuri'
    );
  });

  it('rezumatul are etichete, nu chei', () => {
    expect(
      describeReading('talon', {
        metadata: { marca: 'DACIA', intern: 'x' },
        expiry_date: '2027-06-06',
      })
    ).toEqual(['Marcă: DACIA', 'Scadență ITP: 06.06.2027']);
  });
});

describe('o expirare anterioară emiterii nu poate fi adevărată', () => {
  // Regresie 2026-12-28: certificat de căsătorie (tip creat de user) „expirat" la 1983-11-14.
  it('nu ajunge în fișă, nici din citire, nici în lista de confirmare', () => {
    const read = { metadata: {}, issue_date: '2016-06-12', expiry_date: '1983-11-14' };
    expect(applyReading('custom', form({}), read).values.expiryDate).toBe('');
    expect(applyReading('custom', form({}, '', '2016-06-12'), read).values.expiryDate).toBe('');
    expect(describeReading('custom', read).join()).not.toContain('14.11.1983');
  });

  it('pe talon, o ITP deja depășită rămâne', () => {
    const read = { metadata: {}, issue_date: '2026-03-01', expiry_date: '2025-12-08' };
    expect(applyReading('talon', form({}), read).values.expiryDate).toBe('2025-12-08');
  });
});
