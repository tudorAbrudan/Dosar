import { mergeFuelResults } from '@/services/aiOcrMapper';
import { extractFuelInfo } from '@/services/ocr';
import { reconcileFuelAmounts } from '@/services/ocr/fuelAmounts';

const read = (text: string) => {
  const { liters, price, priceL } = extractFuelInfo(text);
  return { liters, price, perLiter: priceL ?? (price && liters && +(price / liters).toFixed(2)) };
};
const SMALL = { liters: 45.23, price: 461.35, perLiter: 10.2 };
const LARGE = { liters: 100, price: 1020, perLiter: 10.2 };

it.each([
  ['preț întâi', '10,20 X 45,23 L\nTOTAL: 461,35', SMALL],
  ['cantitate întâi', 'MOTORINA\n45,230 L X 10,20\nTOTAL LEI 461,35', SMALL],
  ['fără „L”, produsul dă totalul', 'CAFEA 1,000 X 12,50\n45,230 X 10,20\nTOTAL LEI 461,35', SMALL],
  ['virgulă pierdută la litri', '45230 L X 10,20\nTOTAL: 461,35', SMALL],
  ['virgulă pierdută, fără preț', 'MOTORINA 45230 L\nTOTAL: 461,35', SMALL],
  ['spațiu după virgulă', '45, 230 L X 10,20\nTOTAL: 461,35', SMALL],
  ['total peste o mie', '10,20 X 100,00 L\nTOTAL LEI 1.020,00', LARGE],
  ['totalul pe rândul următor', '100,000 L X 10,20\nTOTAL LEI\n1.020,00\nCARD', LARGE],
])('bon la 10,20 RON/L: %s', (_name, text, expected) => {
  expect(read(text)).toEqual(expected);
});

it('TOTAL TVA nu e totalul bonului', () => {
  expect(read('45,230 L X 10,20\nTOTAL TVA 80,07\nTOTAL LEI 461,35').price).toBe(461.35);
});

it('totalul citit cu virgula la mii se repară și când vine de la AI', () => {
  expect(mergeFuelResults({ price: 1.02 }, { liters: 100 })).toMatchObject({
    liters: 100,
    price: 1020,
  });
});

it('ce nu se poate repara rămâne de completat, nu 0,01 RON/L', () => {
  expect(reconcileFuelAmounts({ liters: 7777, price: 3 }).liters).toBeUndefined();
});

it('prețurile din alte țări rămân neatinse', () => {
  const euro = { liters: 40, price: 64, priceL: 1.6 };
  expect(reconcileFuelAmounts(euro)).toEqual(euro);
  expect(reconcileFuelAmounts({ liters: 40, price: 64 })).toEqual({ liters: 40, price: 64 });
  expect(reconcileFuelAmounts({ liters: 40, price: 24000 })).toEqual({ liters: 40, price: 24000 });
});
