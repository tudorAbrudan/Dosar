/**
 * Ce se întâmplă cu valorile citite (OCR sau AI) când fișa are deja altele.
 *
 * Până la 2026-12-27, la „Trimite documentul la AI" câștiga în tăcere fișa: o serie de șasiu și un an
 * greșite rămâneau, deși AI-ul le citise corect. La date câștiga în tăcere citirea. Acum golurile se
 * completează, iar diferențele se arată și alege omul (`FieldReviewCard`).
 */
import type { DocumentType } from '@/types';
import { NO_EXPIRY_DOC_TYPES } from '@/types';
import { DOCUMENT_FIELDS, EXPIRY_FIELD_LABEL } from '@/types/documentFields';
import type { ExtractResult } from './ocr/types';
import { foldDiacritics } from './ocr/text';

export const ISSUE_DATE_KEY = 'issue_date';
export const EXPIRY_DATE_KEY = 'expiry_date';

/** Valorile din formular; datele AAAA-LL-ZZ, '' = necompletat. */
export interface FormValues {
  metadata: Record<string, string>;
  issueDate: string;
  expiryDate: string;
}

export interface FieldConflict {
  /** Cheia din `DOCUMENT_FIELDS`, `ISSUE_DATE_KEY` sau `EXPIRY_DATE_KEY`. */
  key: string;
  label: string;
  current: string;
  read: string;
}

export interface Reading {
  /** Formularul cu golurile completate. */
  values: FormValues;
  /** Unde s-a citit altceva decât scrie în fișă. */
  conflicts: FieldConflict[];
}

/** „CJ10-ABC" și „CJ-10-ABC", „MOTORINA" și „Motorină", „1.349,81" și „1349.81" sunt același lucru. */
function same(a: string, b: string): boolean {
  const bare = (s: string) =>
    foldDiacritics(s)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  return bare(a) === bare(b);
}

/**
 * Nimic nu expiră înainte de a fi emis: o astfel de dată e citită greșit (un certificat de căsătorie
 * ajungea „expirat" în 1983). Pe talon rămâne: ITP-ul poate fi deja depășit când se emite talonul.
 */
export function impossibleExpiry(type: DocumentType, expiry?: string, issue?: string): boolean {
  return type !== 'talon' && !!expiry && !!issue && expiry < issue;
}

/**
 * @param typed cheile completate de om chiar acum, în formular: rămân, fără întrebare
 */
export function applyReading(
  type: DocumentType,
  current: FormValues,
  read: Pick<ExtractResult, 'metadata' | 'issue_date' | 'expiry_date'>,
  typed: ReadonlySet<string> = new Set()
): Reading {
  const conflicts: FieldConflict[] = [];
  const settle = (key: string, label: string, now: string, found: string | undefined): string => {
    if (!found?.trim()) return now;
    if (!now.trim()) return typed.has(key) ? now : found;
    if (!same(now, found) && !typed.has(key))
      conflicts.push({ key, label, current: now, read: found });
    return now;
  };

  const labels = new Map((DOCUMENT_FIELDS[type] ?? []).map(f => [f.key, f.label]));
  const metadata = { ...current.metadata };
  for (const [key, found] of Object.entries(read.metadata)) {
    const label = labels.get(key);
    // Fără câmp în formular, omul nu are ce compara: rămâne ultima citire.
    metadata[key] = label ? settle(key, label, metadata[key] ?? '', found) : found;
  }

  const issueDate = settle(ISSUE_DATE_KEY, 'Data emisiune', current.issueDate, read.issue_date);
  // Pe talon, o dată mai veche decât cea din fișă e a unei ștampile de mai sus.
  const olderStamp =
    type === 'talon' && !!read.expiry_date && read.expiry_date < current.expiryDate;
  const expiryDate =
    NO_EXPIRY_DOC_TYPES.has(type) ||
    olderStamp ||
    impossibleExpiry(type, read.expiry_date, issueDate)
      ? current.expiryDate
      : settle(
          EXPIRY_DATE_KEY,
          EXPIRY_FIELD_LABEL[type] ?? 'Data expirare',
          current.expiryDate,
          read.expiry_date
        );
  return { values: { metadata, issueDate, expiryDate }, conflicts };
}

/** Formularul cu valorile citite puse peste cele din fișă. */
export function takeRead({ values, conflicts }: Reading): FormValues {
  const next: FormValues = { ...values, metadata: { ...values.metadata } };
  for (const { key, read } of conflicts) {
    if (key === ISSUE_DATE_KEY) next.issueDate = read;
    else if (key === EXPIRY_DATE_KEY) next.expiryDate = read;
    else next.metadata[key] = read;
  }
  return next;
}

/** Sub atâtea caractere, o valoare („5", „80") apare în notă și cu alt înțeles. */
const MIN_REPLACED_LENGTH = 4;

/** Nota scrisă de AI repetă valorile vechi („An fabricație 2020"): se corectează odată cu ele. */
export function correctNote(note: string, conflicts: FieldConflict[]): string {
  return conflicts
    .filter(c => c.current.length >= MIN_REPLACED_LENGTH)
    .reduce((text, { current, read }) => {
      const escaped = current.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return text.replace(new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'g'), () => read);
    }, note);
}

/** AAAA-LL-ZZ → ZZ.LL.AAAA; orice altceva rămâne. */
export function displayValue(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('.') : value;
}

/** Ce s-a citit, pe rânduri „Etichetă: valoare", pentru confirmarea de după OCR. */
export function describeReading(
  type: DocumentType,
  read: Pick<ExtractResult, 'metadata' | 'issue_date' | 'expiry_date'>
): string[] {
  const rows = (DOCUMENT_FIELDS[type] ?? [])
    .filter(f => read.metadata[f.key])
    .map(f => `${f.label}: ${read.metadata[f.key]}`);
  if (read.issue_date) rows.push(`Data emisiune: ${displayValue(read.issue_date)}`);
  if (read.expiry_date && !impossibleExpiry(type, read.expiry_date, read.issue_date)) {
    rows.push(`${EXPIRY_FIELD_LABEL[type] ?? 'Data expirare'}: ${displayValue(read.expiry_date)}`);
  }
  return rows;
}
