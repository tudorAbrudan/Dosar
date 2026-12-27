/**
 * Dispatcher principal + barrel pentru toate extractoarele OCR per tip de document.
 *
 * Fiecare extractor returnează DOAR câmpurile-cheie (2-5 per tip), conform
 * `DOCUMENT_FIELDS` din `types/documentFields.ts`. Textul complet OCR se
 * salvează separat în `documents.ocr_text`.
 */
import type { DocumentType } from '@/types';
import { NO_EXPIRY_DOC_TYPES } from '@/types';
import type { ExtractResult } from './types';
import { isVehicleCertificate } from './certificate';

import {
  extractBuletin,
  extractCertificatBotez,
  extractPasaport,
  extractPermisAuto,
} from './personal';
import {
  extractTalonDoc,
  extractCarteAuto,
  extractRca,
  extractItp,
  extractVigneta,
  extractCasco,
} from './auto';
import {
  extractPad,
  extractActProprietate,
  extractCadastru,
  extractImpozitProprietate,
} from './property';
import {
  extractFactura,
  extractBonCumparaturi,
  extractBonParcare,
  extractGarantie,
  extractContract,
  extractAbonament,
  extractCard,
  extractBilet,
} from './commerce';
import { extractVaccinAnimal, extractDeparazitare, extractVizitaVet } from './animal';
import {
  extractCertificatInregistrare,
  extractAutorizatieActivitate,
  extractActConstitutiv,
  extractCertificatTva,
  extractAsigurareProf,
} from './business';
import { extractStingator, extractGeneric } from './misc';
import { validUntil } from './utils';

// Re-exporturi pentru codul care le importa direct
export type { ExtractResult } from './types';
export { isKnownUtilitySupplier } from './suppliers';

/**
 * @param layoutText același document așezat pe rânduri după poziție (`reconstructLayout`): completează
 *   ce textul brut a despărțit, când OCR-ul citește întâi toate etichetele și apoi toate valorile
 */
export function extractFieldsForType(
  type: DocumentType | string,
  text: string,
  layoutText = ''
): ExtractResult {
  const result = extractFieldsForTypeInner(type, text, layoutText);
  if (layoutText && !isVehicleCertificate(type)) {
    const laidOut = extractFieldsForTypeInner(type, layoutText, '');
    result.metadata = { ...laidOut.metadata, ...result.metadata };
    result.issue_date ??= laidOut.issue_date;
    result.expiry_date ??= laidOut.expiry_date;
  }
  result.expiry_date ??= validUntil(text) ?? validUntil(layoutText);
  // Safety net: tipurile fără expirare nu trebuie să capete expiry_date —
  // chiar dacă regex-ul a prins o dată în document.
  if (NO_EXPIRY_DOC_TYPES.has(type as DocumentType)) {
    delete result.expiry_date;
  }
  return result;
}

function extractFieldsForTypeInner(
  type: DocumentType | string,
  text: string,
  layoutText: string
): ExtractResult {
  switch (type) {
    case 'buletin':
      return extractBuletin(text);
    case 'pasaport':
      return extractPasaport(text);
    case 'permis_auto':
      return extractPermisAuto(text);
    case 'talon':
      return extractTalonDoc(text, layoutText);
    case 'carte_auto':
      return extractCarteAuto(text, layoutText);
    case 'rca':
      return extractRca(text);
    case 'itp':
      return extractItp(text);
    case 'vigneta':
      return extractVigneta(text);
    case 'casco':
      return extractCasco(text);
    case 'pad':
      return extractPad(text);
    case 'factura':
      return extractFactura(text);
    case 'bon_cumparaturi':
      return extractBonCumparaturi(text);
    case 'bon_parcare':
      return extractBonParcare(text);
    case 'garantie':
      return extractGarantie(text);
    case 'contract':
      return extractContract(text);
    case 'act_proprietate':
      return extractActProprietate(text);
    case 'cadastru':
      return extractCadastru(text);
    case 'impozit_proprietate':
      return extractImpozitProprietate(text);
    case 'abonament':
      return extractAbonament(text);
    case 'stingator_incendiu':
      return extractStingator(text);
    case 'vaccin_animal':
      return extractVaccinAnimal(text);
    case 'deparazitare':
      return extractDeparazitare(text);
    case 'vizita_vet':
      return extractVizitaVet(text);
    case 'card':
      return extractCard(text);
    case 'bilet':
      return extractBilet(text);
    case 'certificat_inregistrare':
      return extractCertificatInregistrare(text);
    case 'autorizatie_activitate':
      return extractAutorizatieActivitate(text);
    case 'act_constitutiv':
      return extractActConstitutiv(text);
    case 'certificat_tva':
      return extractCertificatTva(text);
    case 'asigurare_profesionala':
      return extractAsigurareProf(text);
    case 'certificat_botez':
      return extractCertificatBotez(text);
    default:
      return extractGeneric(text);
  }
}

const CAR_PAPERS: ReadonlySet<string> = new Set(['rca', 'casco', 'itp', 'vigneta']);

/**
 * Actele mașinii au datele la locuri fixe (rubrici, perioada poliței). Ghicitul generic din
 * `extractDocumentInfo` greșește la ele: ia ITP-ul drept emitere sau ultima dată din text drept
 * expirare (pe CASCO, scadența ultimei rate).
 */
export function isCarPaper(type: DocumentType | string): boolean {
  return CAR_PAPERS.has(type) || isVehicleCertificate(type);
}

/** Datele de pus în fișă: cele citite de extractorul tipului, altfel cele ghicite, unde are sens. */
export function datesFor(
  type: DocumentType | string,
  extracted: ExtractResult,
  guessed: { issue_date?: string; expiry_date?: string }
): { issue_date?: string; expiry_date?: string } {
  const guess = isCarPaper(type) ? {} : guessed;
  return {
    issue_date: extracted.issue_date ?? guess.issue_date,
    expiry_date: NO_EXPIRY_DOC_TYPES.has(type as DocumentType)
      ? undefined
      : (extracted.expiry_date ?? guess.expiry_date),
  };
}
