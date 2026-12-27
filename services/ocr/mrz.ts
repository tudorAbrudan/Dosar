/**
 * Zona MRZ (rândurile cu „<<<") de pe buletin și pașaport, după ICAO 9303. Datele ei au cifre de
 * control, deci se citesc exact sau deloc: au întâietate față de textul tipărit și față de AI.
 */
import { isValidCnp } from './cnp';

export interface Mrz {
  kind: 'id' | 'passport';
  number?: string;
  surname?: string;
  givenNames?: string;
  /** Cod de 3 litere, ex. ROU */
  nationality: string;
  sex?: 'M' | 'F';
  /** AAAA-LL-ZZ */
  birthDate: string;
  /** AAAA-LL-ZZ */
  expiryDate: string;
  cnp?: string;
}

/** Cifre pe care OCR-ul le citește ca litere, în pozițiile unde pot fi doar cifre. */
const AS_DIGIT: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8' };
const D = '[0-9OQDILSB]';
const digits = (s: string): string => s.replace(/[A-Z]/g, ch => AS_DIGIT[ch] ?? ch);

function checkDigit(value: string): number {
  const sum = [...value].reduce((total, ch, i) => {
    const n = ch === '<' ? 0 : /\d/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 55;
    return total + n * [7, 3, 1][i % 3];
  }, 0);
  return sum % 10;
}

const checks = (value: string, digit: string): boolean => checkDigit(value) === Number(digit);

/** AALLZZ → AAAA-LL-ZZ, sau undefined dacă nu e o zi reală. */
function isoDay(yymmdd: string, century: (yy: number) => number): string | undefined {
  const year = century(Number(yymmdd.slice(0, 2)));
  const iso = `${year}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : undefined;
}

export function readMrz(text: string): Mrz | null {
  const lines = text
    .toUpperCase()
    .replace(/[«‹]/g, '<')
    .split('\n')
    .map(line => line.replace(/\s/g, ''));

  // Buletinul vechi și pașaportul: număr, cetățenie, naștere, sex, expirare pe același rând.
  const wide = new RegExp(
    `([A-Z0-9<]{9})(${D})([A-Z]{3})(${D}{6})(${D})([MF<])(${D}{6})(${D})(.*)`
  );
  // Buletinul electronic (3 rânduri): numărul e pe rândul dinainte.
  const card = new RegExp(`^(${D}{6})(${D})([MF<])(${D}{6})(${D})([A-Z]{3})(.*)`);

  for (let i = 0; i < lines.length; i++) {
    const w = lines[i].match(wide);
    const c = w ? null : lines[i].match(card);
    if (!w && !c) continue;
    const [birth, birthCheck, sex, expiry, expiryCheck, nationality, optional] = w
      ? [w[4], w[5], w[6], w[7], w[8], w[3], w[9]]
      : [c![1], c![2], c![3], c![4], c![5], c![6], c![7]];
    const born = digits(birth);
    const until = digits(expiry);
    if (!checks(born, digits(birthCheck)) || !checks(until, digits(expiryCheck))) continue;

    const thisYear = new Date().getFullYear() % 100;
    const birthDate = isoDay(born, yy => (yy > thisYear ? 1900 : 2000) + yy);
    const expiryDate = isoDay(until, yy => 2000 + yy);
    if (!birthDate || !expiryDate) continue;

    const names = readNames(lines);
    const passport = names?.passport ?? /^[0-9<]+$/.test(w?.[1] ?? 'A');
    return {
      kind: passport ? 'passport' : 'id',
      number: w ? numberIn(w[1], w[2]) : cardNumber(lines),
      surname: names?.surname,
      givenNames: names?.givenNames,
      nationality,
      sex: sex === '<' ? undefined : (sex as 'M' | 'F'),
      birthDate,
      expiryDate,
      cnp: cnpFrom(digits(optional), born),
    };
  }
  return null;
}

function numberIn(raw: string, digit: string): string | undefined {
  if (checks(raw, digits(digit))) return raw.replace(/</g, '');
  // Două litere și cifre pe buletin, doar cifre pe pașaport: restul sunt citiri greșite.
  const fixed = raw.replace(/^([A-Z]{2})?(.*)$/, (_, letters = '', rest) => letters + digits(rest));
  return checks(fixed, digits(digit)) ? fixed.replace(/</g, '') : undefined;
}

function cardNumber(lines: string[]): string | undefined {
  for (const line of lines) {
    const m = line.match(new RegExp(`^I[A-Z<]ROU([A-Z0-9<]{9})(${D})`));
    if (m) return numberIn(m[1], m[2]);
  }
  return undefined;
}

function readNames(
  lines: string[]
): { surname: string; givenNames: string; passport?: boolean } | null {
  for (const line of lines) {
    const m = line.match(/^(I[A-Z<]ROU|P[A-Z<]ROU)?([A-Z]+(?:<[A-Z]+)*)<<([A-Z]+(?:<[A-Z]+)*)/);
    if (!m) continue;
    const words = (s: string) => s.replace(/</g, ' ');
    return {
      surname: words(m[2]),
      givenNames: words(m[3]),
      passport: m[1] ? m[1].startsWith('P') : undefined,
    };
  }
  return null;
}

/** Pașaportul are CNP-ul întreg; buletinul vechi, prima cifră și ultimele șase (restul e nașterea). */
function cnpFrom(optional: string, born: string): string | undefined {
  const full = optional.match(/\d{13}/)?.[0];
  if (full && isValidCnp(full)) return full;
  const short = optional.match(/^(\d)(\d{6})/);
  const rebuilt = short && `${short[1]}${born}${short[2]}`;
  return rebuilt && isValidCnp(rebuilt) ? rebuilt : undefined;
}
