/**
 * Răspunsul AI-ului, corectat cu ce se citește sigur din textul documentului: rubricile codificate ale
 * talonului / CIV-ului și perioada poliței RCA. AI-ul completează golurile, nu interpretează peste ele.
 */
import type { DocumentType } from '@/types';
import { todayIso } from '../localDate';
import { itpDateFromText } from './auto';
import {
  isoToRo,
  isVehicleCertificate,
  readCertificateCodes,
  reconcileCertificateFields,
} from './certificate';
import { allDates, findPolicyPeriod } from './utils';

export interface AiReading {
  fields: Record<string, string>;
  /** AAAA-LL-ZZ */
  issueDate?: string;
  /** AAAA-LL-ZZ */
  expiryDate?: string;
}

/** @param texts același document citit în mai multe feluri, în ordinea încrederii */
export function reconcileWithText(
  type: DocumentType | string | undefined,
  texts: string[],
  ai: AiReading
): AiReading {
  if (type && isVehicleCertificate(type)) {
    const codes = readCertificateCodes(...texts);
    // Prima înmatriculare (B) nu e data documentului.
    const guessed = ai.issueDate === codes.firstRegistration ? undefined : ai.issueDate;
    const issueDate = codes.issuedOn ?? codes.registeredOn ?? guessed;
    const fields = reconcileCertificateFields(type, codes, ai.fields);
    if (type !== 'talon') {
      // Un an care nu apare pe document e ghicit sau copiat din exemplul din instrucțiuni.
      if (!texts.some(text => text.includes(fields.an_fabricatie))) delete fields.an_fabricatie;
      return { ...ai, fields, issueDate };
    }
    const expiryDate =
      itpFromAi(ai.expiryDate, texts, issueDate) ?? itpDateFromText(texts, issueDate);
    delete fields.itp_expiry_date;
    if (expiryDate) fields.itp_expiry_date = isoToRo(expiryDate);
    return { ...ai, fields, issueDate, expiryDate };
  }
  if (type === 'rca' || type === 'casco') {
    const period = texts.map(findPolicyPeriod).find(Boolean);
    if (!period) return ai;
    return {
      ...ai,
      fields: { ...ai.fields, valid_from: isoToRo(period.from) },
      expiryDate: period.to,
    };
  }
  return ai;
}

/**
 * Data ITP propusă de AI. Se aruncă dacă e a altei rubrici sau dacă e data tipărită, deja trecută: atunci
 * AI-ul n-a văzut ștampila de sub ea, scrisă de mână.
 */
function itpFromAi(
  iso: string | undefined,
  texts: string[],
  issuedOn: string | undefined
): string | undefined {
  if (!iso || iso <= (issuedOn ?? '')) return undefined;
  const printed = texts.some(text => allDates(text).includes(iso));
  return printed && iso < todayIso() ? undefined : iso;
}
