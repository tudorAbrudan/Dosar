/**
 * Răspunsul AI-ului, verificat cu textul din care a fost făcut. Un model mic copiază uneori valorile de
 * exemplu din instrucțiuni („an_fabricatie: 2020") sau inventează un număr plauzibil: o valoare cu cifre
 * care nu apare în document se aruncă. Un câmp gol se vede; unul greșit, nu.
 *
 * Doar pentru cererile fără poză: din poză, AI-ul poate citi și ce a scăpat OCR-ul.
 */
import { addDaysIso, toLocalIso } from '../localDate';
import { extractDobFromCnp } from '../ocr';
import { isoToRo } from './certificate';
import { findCnp } from './cnp';
import { foldDiacritics } from './text';
import { allDates } from './utils';

/** Doar litere mari și cifre, cu literele pe care OCR-ul le confundă aduse la cifra lor. */
function skeleton(text: string): string {
  return foldDiacritics(text)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/[OQ]/g, '0')
    .replace(/[IL]/g, '1');
}

const MONTHS = [
  'ian',
  'feb',
  'mar',
  'apr',
  'mai',
  'iun',
  'iul',
  'aug',
  'sep',
  'oct',
  'noi|nov',
  'dec',
];

/**
 * Data apare în text, cu luna în cifre sau în litere și anul întreg sau din două cifre. Fără zi („03/29",
 * „martie 2026") contează doar dacă nici în text nu e una.
 */
export function isDateInText(iso: string, text: string): boolean {
  const [year, month, day] = iso.split('-');
  const plain = foldDiacritics(text)
    .toLowerCase()
    .replace(/[oO](?=\d)|(?<=\d)[oO]/g, '0');
  const y = `(?:${year}|${year.slice(2)})`;
  const m = `(?:0?${Number(month)}|(?:${MONTHS[Number(month) - 1]})[a-z/]*(?:\s*[a-z]{3,})?)`;
  const d = `0?${Number(day)}`;
  const sep = '[\\s.,/-]{0,3}';
  return new RegExp(
    `(?<!\\d)(?:${d}${sep}${m}${sep}${y}|${year}${sep}${m}${sep}${d}|(?<!\\d${sep})${m}${sep}${y})(?!\\d)`
  ).test(plain);
}

/** Valabilități date în zile (biletul de trimitere, extrasul de carte funciară). */
const VALID_DAYS = [30, 60, 90];

/**
 * Expirarea e tipărită sau se calculează dintr-o dată tipărită: „Garanție 24 luni" de la cumpărare, un
 * bilet de trimitere valabil 30 de zile.
 */
export function isExpiryFromText(iso: string, text: string): boolean {
  if (isDateInText(iso, text)) return true;
  return allDates(text).some(from => {
    if (from >= iso) return false;
    if (VALID_DAYS.some(days => addDaysIso(from, days) === iso)) return true;
    const [y, m] = from.split('-').map(Number);
    const [ey, em] = iso.split('-').map(Number);
    const months = (ey - y) * 12 + (em - m);
    const day = Number(from.slice(8));
    return [months, months + 1].some(n =>
      [day, day - 1].some(d => toLocalIso(new Date(y, m - 1 + n, d)) === iso)
    );
  });
}

function isInText(value: string, text: string, textSkeleton: string): boolean {
  const date = value.match(/^(\d{2})[./-](\d{2})[./-](\d{4})$/);
  if (date) return isDateInText(`${date[3]}-${date[2]}-${date[1]}`, text);
  // Fiecare grup cu cifre, pe rând: „RX 123456" poate fi tipărit „SERIA RX NR 123456".
  return value
    .split(/[\s,;()–—-]+/)
    .filter(part => /\d/.test(part))
    .every(part => {
      // Suma „1234.50" e tipărită „1.234,50"; „250.00", uneori doar „250".
      const whole = part.replace(/[.,]0{1,2}$/, '');
      return textSkeleton.includes(skeleton(whole));
    });
}

export function dropUngrounded(
  fields: Record<string, string>,
  text: string
): Record<string, string> {
  const textSkeleton = skeleton(text);
  const cnp = findCnp(text);
  const born = cnp && extractDobFromCnp(cnp);
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([, value]) =>
        !/\d/.test(value) ||
        isInText(value, text, textSkeleton) ||
        // Data nașterii se deduce din CNP.
        (!!born && value === isoToRo(born))
    )
  );
}
