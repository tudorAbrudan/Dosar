import { parseLocalDay } from './localDate';

export const STALE_EXPIRED_DAYS = 30;

/** Pragul „Expiră curând" din lista de documente și din fișa entității. */
export const EXPIRING_SOON_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function daysUntilExpiry(expiryDate: string, now: Date = new Date()): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // Rotunjire, nu împărțire exactă: zilele de schimbare a orei au 23 sau 25 de ore.
  return Math.round((parseLocalDay(expiryDate).getTime() - today.getTime()) / MS_PER_DAY);
}

/** Textul scurt de pe etichete, până la pragul „expiră curând”. */
export function expiryBadgeLabel(days: number): string {
  if (days < 0) return 'Expirat';
  return days === 0 ? 'Astăzi' : `${days}z`;
}

export function isExpired(expiryDate: string, now: Date = new Date()): boolean {
  return daysUntilExpiry(expiryDate, now) < 0;
}

export function isStaleExpired(expiryDate: string, now: Date = new Date()): boolean {
  return daysUntilExpiry(expiryDate, now) < -STALE_EXPIRED_DAYS;
}
