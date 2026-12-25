import { extractFuelInfo, extractInvoiceInfo } from '@/services/ocr';
import { extractRca } from '@/services/ocr/auto';
import {
  extractAbonament,
  extractBonCumparaturi,
  extractBonParcare,
  extractFactura,
} from '@/services/ocr/commerce';
import { normalizeAmount } from '@/services/ocr/money';
import { extractImpozitProprietate } from '@/services/ocr/property';

// Regresie 2026-12-25: „1.234,56” se citea 1.23 după etichetă și 234.56 înaintea monedei.
it.each([
  ['1.234,56', '1234.56'],
  ['1 234,56', '1234.56'],
  ['1\u00a0234,56', '1234.56'],
  ['1,234.56', '1234.56'],
  ['12.345.678,90', '12345678.90'],
  ['1234,56', '1234.56'],
  ['59,50', '59.50'],
  ['1.234', '1234'],
  ['50', '50'],
])('%s → %s', (raw, expected) => expect(normalizeAmount(raw)).toBe(expected));

it.each([
  ['1.234,56', '1234.56'],
  ['1 234,56', '1234.56'],
  ['1234.56', '1234.56'],
  ['59,50', '59.50'],
])('fiecare extractor citește întreaga sumă: %s', (raw, expected) => {
  expect(extractFactura(`Subtotal: 10,00\nTotal de plată: ${raw} lei`).metadata.amount).toBe(
    expected
  );
  expect(extractInvoiceInfo(`SUBTOTAL: 10,00\nTOTAL: ${raw}`).amount).toBe(expected);
  expect(extractBonCumparaturi(`SUBTOTAL 10,00\nTOTAL ${raw}`).metadata.amount).toBe(expected);
  expect(extractBonParcare(`Total: ${raw} LEI`).metadata.amount).toBe(expected);
  expect(extractAbonament(`Tarif: ${raw} RON`).metadata.amount).toBe(expected);
  expect(extractImpozitProprietate(`Total impozit: ${raw} RON`).metadata.amount).toBe(expected);
  expect(extractRca(`Prima de asigurare: ${raw} RON`).metadata.prima).toBe(expected);
  expect(extractRca(`Total de plată: ${raw} lei`).metadata.prima).toBe(expected);
  expect(extractFuelInfo(`TOTAL: ${raw}`).price).toBe(Number(expected));
});

it('fără etichetă, suma dinaintea monedei', () => {
  expect(extractFactura('Servicii 1.234,56 lei').metadata.amount).toBe('1234.56');
  // Cantitate urmată de preț: spațiul nu unește cele două numere.
  expect(extractFactura('Ulei 2 234,56 lei').metadata.amount).toBe('234.56');
  expect(extractFuelInfo('1.234,56 RON').price).toBe(1234.56);
});

it('ultimul „total de plată” câștigă, iar sumele fără bani rămân întregi', () => {
  const text = 'Total de plată: 1.000,00\nSold restant\nTotal de plată: 2.500,10';
  expect(extractFactura(text).metadata.amount).toBe('2500.10');
  expect(extractImpozitProprietate('Total impozit: 1.234 lei').metadata.amount).toBe('1234');
  expect(extractBonParcare('Total: 5 lei').metadata.amount).toBe('5');
});
