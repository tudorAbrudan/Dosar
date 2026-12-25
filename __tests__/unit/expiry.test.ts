import { daysUntilExpiry, expiryBadgeLabel, isExpired } from '@/services/expiry';
import { addDaysIso, todayIso } from '@/services/localDate';
import type { Document } from '@/types';
import { findOverlappingDoc } from '@/services/vehicleDocChecks';

const at = (hour: number, minute = 0) => new Date(2026, 11, 25, hour, minute);

// Regresie 2026-12-25: RCA-ul expirat ieri apărea „Astăzi”, cel de azi „1z”.
it.each([at(0, 30), at(1, 59), at(12), at(23, 59)])('zilele rămase nu depind de oră: %s', now => {
  expect(daysUntilExpiry('2026-12-24', now)).toBe(-1);
  expect(daysUntilExpiry('2026-12-25', now)).toBe(0);
  expect(daysUntilExpiry('2026-12-26', now)).toBe(1);
  expect(isExpired('2026-12-25', now)).toBe(false);
  expect(isExpired('2026-12-24', now)).toBe(true);
});

it('trecerea la ora de vară nu schimbă numărul de zile', () => {
  expect(daysUntilExpiry('2026-03-30', new Date(2026, 2, 28, 12))).toBe(2);
  expect(daysUntilExpiry('2026-10-26', new Date(2026, 9, 24, 12))).toBe(2);
  expect(addDaysIso('2026-03-10', 30)).toBe('2026-04-09');
  expect(addDaysIso('2026-12-25', 30)).toBe('2027-01-24');
});

it('etichetele', () => {
  expect([-1, 0, 1, 30].map(expiryBadgeLabel)).toEqual(['Expirat', 'Astăzi', '1z', '30z']);
});

describe('la jumătate de oră după miezul nopții', () => {
  beforeEach(() => jest.useFakeTimers({ now: at(0, 30) }));
  afterEach(() => jest.useRealTimers());

  it('„azi” e ziua de pe telefon, nu cea UTC', () => {
    expect(todayIso()).toBe('2026-12-25');
    const old = { id: 'd', type: 'rca', expiry_date: '2026-12-24' } as Document;
    expect(findOverlappingDoc([old], { type: 'rca', expiry_date: '2027-12-24' })).toBeNull();
  });
});
