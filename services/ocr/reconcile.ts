/**
 * Răspunsul AI-ului, corectat cu ce se citește sigur din textul documentului: rubricile codificate ale
 * talonului / CIV-ului și perioada poliței RCA. AI-ul completează golurile, nu interpretează peste ele.
 */
import type { DocumentType } from '@/types';
import {
  isoToRo,
  isVehicleCertificate,
  readCertificateCodes,
  reconcileCertificateFields,
} from './certificate';
import { findPolicyPeriod } from './utils';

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
    return {
      ...ai,
      fields: reconcileCertificateFields(type, codes, ai.fields),
      issueDate: codes.issuedOn ?? codes.registeredOn ?? guessed,
    };
  }
  if (type === 'rca') {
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
