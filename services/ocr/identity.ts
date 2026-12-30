/**
 * Actele de identitate deja salvate, completate din textul citit atunci. Până la 3.20.1, din buletin se
 * salvau doar CNP-ul, seria și adresa, iar ca adresă rămânea uneori eticheta tipărită („/Adresse/Address").
 */
import type { Document } from '@/types';
import { isValidCnp } from './cnp';
import { extractFieldsForType } from './index';
import { foldDiacritics } from './text';
import type { ExtractResult } from './types';

type SavedPaper = Pick<Document, 'type' | 'metadata' | 'issue_date' | 'ocr_text'>;

export interface IdentityPaper {
  fields: Record<string, string>;
  /** AAAA-LL-ZZ */
  issueDate?: string;
}

/** Valori care nu pot fi adevărate, oricine le-ar fi scris. */
const IMPOSSIBLE: Record<string, (value: string) => boolean> = {
  cnp: value => !isValidCnp(value.replace(/\D/g, '')),
  address: value => /adresse|address/i.test(value),
};

const bare = (value: string): string =>
  foldDiacritics(value)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

/** Doar strada sau doar localitatea dintr-o adresă care pe act e întreagă. */
function isPartOf(value: string, whole: string | undefined): boolean {
  return !!whole && bare(whole).includes(bare(value));
}

/** Rămâne ce e în fișă (poate corectat de om); se completează golurile și se înlocuiesc valorile imposibile. */
export function completeIdentityPaper(doc: SavedPaper): IdentityPaper {
  const read: ExtractResult = doc.ocr_text
    ? extractFieldsForType(doc.type, doc.ocr_text)
    : { metadata: {} };
  const kept = Object.entries(doc.metadata ?? {}).filter(
    ([key, value]) =>
      value?.trim() &&
      !IMPOSSIBLE[key]?.(value) &&
      !(key === 'address' && isPartOf(value, read.metadata.address))
  );
  return {
    fields: { ...read.metadata, ...Object.fromEntries(kept) },
    issueDate: doc.issue_date || read.issue_date,
  };
}
