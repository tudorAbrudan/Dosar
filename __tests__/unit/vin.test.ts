import { findVin, normalizeVin, repairVin, vinProblem } from '@/services/vin';

describe('seria de șasiu', () => {
  it.each([
    ['WV2ZZZ7HZKH012045', null],
    ['wv2 zzz7hz-kh012045', null],
    ['', null],
    [undefined, null],
    // Vehicule vechi: serii scurte, cu orice literă.
    ['UAZ469O12', null],
    ['WV2ZZZ7HZKHO12045', /I, O sau Q/],
    ['WV2ZZZ7HZKH0I2045', /I, O sau Q/],
    ['WV2ZZZ7HZKH0Q2045', /I, O sau Q/],
    ['WV2ZZZ7HZKH0120456', /17 caractere \(ai 18\)/],
    ['WV2', /17 caractere \(ai 3\)/],
  ])('vinProblem(%s)', (vin, expected) => {
    const problem = vinProblem(vin);
    if (expected === null) expect(problem).toBeNull();
    else expect(problem).toMatch(expected);
  });

  it('repară doar seriile de 17 caractere citite din poză', () => {
    expect(repairVin('WV2ZZZ7HZKHOI2Q45')).toBe('WV2ZZZ7HZKH012045');
    expect(repairVin('UAZ469O12')).toBe('UAZ469O12');
    expect(normalizeVin(' wv2-zzz ')).toBe('WV2ZZZ');
  });

  it('o găsește după etichetă sau singură, și fragmentată', () => {
    expect(findVin('E WV2ZZZ7HZKHO12045\nK e13')).toBe('WV2ZZZ7HZKH012045');
    expect(findVin('NIV: WV2 ZZZ7HZ KH012045')).toBe('WV2ZZZ7HZKH012045');
    expect(findVin('text\nWV2ZZZ7HZKH012045\ntext')).toBe('WV2ZZZ7HZKH012045');
  });

  it('un text sau un număr de 17 caractere nu e o serie', () => {
    expect(findVin('E STRADA EXEMPLULUI NR')).toBeNull();
    expect(findVin('12345678901234567')).toBeNull();
    expect(findVin('CONTRACTDEVANZARE')).toBeNull();
  });
});
