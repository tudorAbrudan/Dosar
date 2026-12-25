/**
 * Zile calendaristice în fusul telefonului, ca `YYYY-MM-DD`.
 *
 * `toISOString()` dă ziua UTC: între miezul nopții și ora 2-3 în România e încă ieri, deci
 * „azi” calculat așa muta expirările cu o zi (păzit de ast-grep, `no-utc-today`).
 */

export function toLocalIso(d: Date): string {
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

export function todayIso(): string {
  return toLocalIso(new Date());
}

/** Miezul nopții local al zilei. `new Date('2026-01-05')` ar fi miezul nopții UTC. */
export function parseLocalDay(iso: string): Date {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function addDaysIso(iso: string, days: number): string {
  const d = parseLocalDay(iso);
  d.setDate(d.getDate() + days);
  return toLocalIso(d);
}
