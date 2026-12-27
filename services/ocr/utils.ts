/**
 * Utilități partajate pentru extractoarele OCR — parsare date, căutări în ferestre de linii.
 */

import { toLocalIso } from '../localDate';
import { foldDiacritics, joinDates } from './text';

/** Convertește DD.MM.YYYY / DD/MM/YYYY / DD-MM-YYYY în YYYY-MM-DD. */
export function parseDate(s: string): string | undefined {
  const m = s.match(/(\d{2})[.\/-](\d{2})[.\/-](\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return undefined;
}

/**
 * Caută prima dată DD.MM.YYYY găsită pe o linie care matchează `keyword`,
 * sau pe următoarele `windowLines` linii. Returnează YYYY-MM-DD sau undefined.
 */
export function findDateNear(text: string, keyword: RegExp, windowLines = 1): string | undefined {
  // Etichetele se caută fără diacritice: OCR-ul le schimbă semnul („Valabilå pånă la").
  const lines = joinDates(foldDiacritics(text)).split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (keyword.test(lines[i])) {
      const d = parseDate(lines[i]);
      if (d) return d;
      for (let j = 1; j <= windowLines && i + j < lines.length; j++) {
        const d2 = parseDate(lines[i + j]);
        if (d2) return d2;
      }
    }
  }
  return undefined;
}

/** „Valabilă de la 01.02.2026 până la 31.01.2027": sfârșitul, nu prima dată de pe rând. */
export function validUntil(text: string): string | undefined {
  const plain = joinDates(foldDiacritics(text));
  const m = plain.match(
    /(?:valabil|perioada)[^\n]{0,80}?pana (?:la|in)(?: data(?: de)?)?[:\s]*(\d{2}[./-]\d{2}[./-]\d{4})/i
  );
  return m ? parseDate(m[1]) : undefined;
}

/** Returnează prima dată DD.MM.YYYY găsită în text, ca YYYY-MM-DD. */
export function firstDate(text: string): string | undefined {
  const m = text.match(/(\d{2})[.\/-](\d{2})[.\/-](\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return undefined;
}

/** Toate datele ZZ.LL.AAAA reale din text, ca AAAA-LL-ZZ, crescător și fără repetări. */
export function allDates(text: string): string[] {
  const found = [...joinDates(text).matchAll(/\b(\d{2})[.\/-](\d{2})[.\/-](\d{4})\b/g)]
    .map(m => `${m[3]}-${m[2]}-${m[1]}`)
    .filter(iso => {
      const date = new Date(`${iso}T00:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso);
    });
  return [...new Set(found)].sort();
}

/** Convertește MM/YYYY în număr comparabil (YYYYMM) pentru sortare/comparare. */
export function mmYyyyToSortKey(mm: string, yyyy: string): number {
  return parseInt(yyyy) * 100 + parseInt(mm);
}

/**
 * Perioada unei polițe auto: două date din text între care sunt exact 1–12 luni minus o zi
 * („14.11.2026 – 13.11.2027"). Regula ține indiferent cum așază OCR-ul etichetele și nu confundă
 * începutul cu data emiterii. La mai multe perechi (Carte Verde + contract) câștigă cea mai lungă.
 */
export function findPolicyPeriod(text: string): { from: string; to: string } | undefined {
  const dates = allDates(text);
  let best: { from: string; to: string; months: number } | undefined;
  for (const from of dates) {
    for (const to of dates) {
      if (to <= from) continue;
      const months = wholeMonths(from, to);
      if (months && (!best || months >= best.months)) best = { from, to, months };
    }
  }
  return best && { from: best.from, to: best.to };
}

/** Câte luni (1–12) acoperă intervalul, dacă se termină cu o zi înainte de aceeași zi a lunii. */
function wholeMonths(from: string, to: string): number | undefined {
  const [y, m, d] = from.split('-').map(Number);
  for (let months = 1; months <= 12; months++) {
    const end = new Date(Date.UTC(y, m - 1 + months, d));
    end.setUTCDate(end.getUTCDate() - 1);
    if (end.toISOString().slice(0, 10) === to) return months;
  }
  return undefined;
}

/** Câte luni sunt între două inspecții ITP, după vechimea și felul mașinii. */
const INSPECTION_MONTHS = [6, 12, 24, 36];

/**
 * Inspecția și următoarea, de pe raportul ITP: două date la exact 6, 12, 24 sau 36 de luni una de alta
 * (ori cu o zi mai puțin). Ține și când OCR-ul desparte etichetele de date.
 */
export function findInspectionPeriod(text: string): { from: string; to: string } | undefined {
  const dates = allDates(text);
  for (const to of [...dates].reverse()) {
    for (const from of dates) {
      const [y, m, d] = from.split('-').map(Number);
      const due = INSPECTION_MONTHS.flatMap(months =>
        [d, d - 1].map(day => toLocalIso(new Date(y, m - 1 + months, day)))
      );
      if (due.includes(to)) return { from, to };
    }
  }
  return undefined;
}
