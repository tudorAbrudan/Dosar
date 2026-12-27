/**
 * Tipul spus chiar de document, din semne care nu apar pe alt act: rubricile codificate ale talonului și
 * CIV-ului, zona MRZ a buletinului și pașaportului, titlul poliței PAD.
 *
 * Bate AI-ul: pe textul unui talon, clasificatorul a răspuns „ITP, 99%" din cauza tabelului de inspecții.
 */
import type { DocumentType } from '@/types';
import { certificateType } from './certificate';
import { readMrz } from './mrz';
import { foldDiacritics } from './text';

export function certainDocumentType(text: string): DocumentType | null {
  const certificate = certificateType(text);
  if (certificate) return certificate;

  const plain = foldDiacritics(text).toLowerCase();
  // Copia unui act poate fi într-un contract sau pe o cerere: MRZ-ul contează doar pe o pagină scurtă.
  const mrz = text.length < 1500 ? readMrz(text) : null;
  if (mrz) return mrz.kind === 'passport' ? 'pasaport' : 'buletin';

  if (/asigurare(?:a)? obligatorie\s+a\s+locuint/.test(plain) && /dezastre/.test(plain))
    return 'pad';
  return null;
}
