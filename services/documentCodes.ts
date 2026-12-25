/**
 * Codurile tipărite pe actele mașinii, citite pe telefon: QR-ul Cărții Verzi (polița RCA) și codul de
 * bare al cărții de identitate a vehiculului (CIV), care conține chiar seria ei. Spre deosebire de OCR
 * și de AI, un cod se citește exact sau deloc, deci valorile lui au întâietate.
 */
import { deleteTemporary, toFileUri } from '@/services/fileUtils';
import { isPdfFile } from '@/services/pdfExtractor';
import type { Document, DocumentType } from '@/types';
import { readCodesFromImage, type ScannedCode } from '@/modules/barcode-reader/src';
import { getPdfPageCount, renderPdfPage } from '@/modules/pdf-renderer/src';
import type { ExtractResult } from './ocr/types';
import { detectDocumentType } from './ocr';
import { extractFieldsForType } from './ocrExtractors';
import { applyItpReviewFlag, talonItpNeedsReview } from './vehicleStatus';
import { greenCardFields, parseGreenCard, type GreenCard } from './ocr/greenCard';

export interface DocumentCodes {
  policy?: GreenCard;
  civSeries?: string;
}

/** Cartea Verde e printre primele pagini; restul poliței sunt condiții. */
const MAX_PDF_PAGES = 5;
/** ~216 DPI: destul pentru un QR de 3 cm cu tot JSON-ul poliței. */
const PDF_SCALE = 3;

export function interpretCodes(codes: ScannedCode[]): DocumentCodes {
  const found: DocumentCodes = {};
  for (const code of codes) {
    const policy = parseGreenCard(code.text);
    if (policy) found.policy ??= policy;
    const series = code.text.trim().toUpperCase();
    if (!code.isQr && /^[A-Z]\d{6,7}$/.test(series)) found.civSeries ??= series;
  }
  return found;
}

/** Codurile dintr-o poză sau un PDF. Un cod necitit nu oprește adăugarea documentului. */
export async function readDocumentCodes(filePath: string): Promise<DocumentCodes> {
  const uri = toFileUri(filePath);
  try {
    if (!isPdfFile(filePath)) return interpretCodes(await readCodesFromImage(uri));

    const pages = Math.min(await getPdfPageCount(uri), MAX_PDF_PAGES);
    for (let page = 0; page < pages; page++) {
      const image = await renderPdfPage(uri, page, PDF_SCALE);
      try {
        const found = interpretCodes(await readCodesFromImage(image));
        if (found.policy || found.civSeries) return found;
      } finally {
        // O ștergere refuzată nu pierde codul citit.
        await deleteTemporary(image).catch(() => undefined);
      }
    }
  } catch (e) {
    console.warn('[documentCodes] cod necitit:', e instanceof Error ? e.message : 'necunoscut');
  }
  return {};
}

export function mergeCodes(pages: Iterable<DocumentCodes>): DocumentCodes {
  const merged: DocumentCodes = {};
  for (const codes of pages) {
    merged.policy ??= codes.policy;
    merged.civSeries ??= codes.civSeries;
  }
  return merged;
}

/** Peste ce s-a citit din text: codul câștigă, pentru tipul de document al lui. */
export function withCodes(
  type: DocumentType,
  extracted: ExtractResult,
  codes: DocumentCodes
): ExtractResult {
  if (type === 'rca' && codes.policy) {
    return {
      ...extracted,
      metadata: { ...extracted.metadata, ...greenCardFields(codes.policy) },
      expiry_date: codes.policy.validTo ?? extracted.expiry_date,
    };
  }
  if (type === 'carte_auto' && codes.civSeries) {
    return { ...extracted, metadata: { ...extracted.metadata, serie_civ: codes.civSeries } };
  }
  return extracted;
}

/**
 * Tipul unui document salvat, după ce i se adaugă o pagină: cel ales rămâne. Se ghicește doar la
 * „Altele”. Altfel poza Cărții Verzi pusă la talon îl făcea RCA (cu data ITP pierdută), iar o pagină
 * de condiții făcea dintr-un RCA un CASCO, fără nicio întrebare.
 */
export function typeWithAddedPage(
  current: DocumentType,
  page: { text: string; codes: DocumentCodes }
): DocumentType {
  if (current !== 'altul') return current;
  return (page.codes.policy ? 'rca' : detectDocumentType(page.text)) ?? current;
}

/**
 * O pagină adăugată la un act al mașinii deja salvat (ex. Cartea Verde la poliță): completează golurile.
 * Ce e în fișă rămâne, poate fi corectat de om; doar valorile din cod le înlocuiesc.
 */
export function readAddedCarPage(
  doc: Document,
  type: DocumentType,
  page: { text: string; layoutText: string; codes: DocumentCodes }
): Pick<Document, 'issue_date' | 'expiry_date' | 'metadata'> {
  const read = withCodes(type, extractFieldsForType(type, page.text, page.layoutText), page.codes);
  const exact = withCodes(type, { metadata: {} }, page.codes);
  const kept = Object.fromEntries(Object.entries(doc.metadata ?? {}).filter(([, v]) => v?.trim()));
  const expiry = exact.expiry_date ?? doc.expiry_date ?? read.expiry_date;
  return {
    issue_date: doc.issue_date ?? read.issue_date,
    expiry_date: expiry,
    metadata: applyItpReviewFlag(
      { ...read.metadata, ...kept, ...exact.metadata },
      type,
      expiry ?? '',
      talonItpNeedsReview(doc) ? '' : (doc.expiry_date ?? '')
    ),
  };
}

/** Mașina din aplicație căreia îi aparține polița: același număr sau aceeași serie de șasiu. */
export function vehicleOfPolicy(
  policy: GreenCard,
  vehicles: { id: string; plate_number?: string }[],
  identifiers: Map<string, { plate?: string; vin?: string }>
): string | undefined {
  const same = (a: string | undefined, b: string | undefined) =>
    !!a && !!b && a.replace(/[^A-Za-z0-9]/g, '').toUpperCase() === b;
  return vehicles.find(v => {
    const known = identifiers.get(v.id);
    return (
      same(known?.vin, policy.vin) ||
      same(known?.plate, policy.plate) ||
      same(v.plate_number, policy.plate)
    );
  })?.id;
}
