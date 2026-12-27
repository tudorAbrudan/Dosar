/**
 * Citirea unei pagini cu AI (butonul „Trimite documentul la AI" din adăugare și editare).
 *
 * La talon, rubricile tipărite se citesc pe telefon, deci AI-ului îi rămâne doar data ITP scrisă de mână:
 * pleacă numai tabelul de inspecții, decupat. Pagina întreagă se trimite dacă lipsesc rubrici.
 */
import type { DocumentType } from '@/types';
import { readItpStamp } from './itpStamp';
import { isoToRo } from './ocr/certificate';
import type { ExtractResult } from './ocrExtractors';
import { extractFieldsForType } from './ocrExtractors';
import { extractFieldsWithLlm } from './ocrLlmExtractor';
import { loadPageBase64ForAi, withPageImage } from './pdfOcr';

/** Fără ele, talonul nu e citit: fișa mașinii și oferta RCA au nevoie de toate. */
const TALON_ESSENTIALS = [
  'plate',
  'marca',
  'vin',
  'masa_max_kg',
  'data_prima_inmatriculare',
  'combustibil',
];

export interface PageToRead {
  type: DocumentType;
  uri: string;
  ocrText: string;
  /** false = pagina pleacă doar ca text (paginile din urmă, citite bine pe telefon). */
  withImage?: boolean;
}

export async function readPageWithAi(page: PageToRead): Promise<ExtractResult> {
  if (page.type === 'talon') return readTalon(page);
  return readWholePage(page);
}

async function readWholePage({
  type,
  uri,
  ocrText,
  withImage = true,
}: PageToRead): Promise<ExtractResult> {
  const image = withImage ? await loadPageBase64ForAi(uri, type) : undefined;
  return extractFieldsWithLlm(type, ocrText, image);
}

async function readTalon(page: PageToRead): Promise<ExtractResult> {
  const local = extractFieldsForType('talon', page.ocrText);
  const complete = TALON_ESSENTIALS.every(key => local.metadata[key]);
  const [stamp, whole] = await Promise.all([
    withPageImage(page.uri, readItpStamp),
    complete ? null : readWholePage(page),
  ]);
  // Poza fără anexă și fără nimic de completat: nu s-a trimis nimic la AI.
  const read = whole ?? { ...local, ocr_text: page.ocrText };
  // Ștampila găsită, dar necitită sigur: nici data ghicită din pagina întreagă nu e bună.
  const itp = stamp?.found ? (stamp.date ?? local.expiry_date) : read.expiry_date;
  return {
    ...read,
    expiry_date: itp,
    metadata: withItpDate(read.metadata, itp),
  };
}

function withItpDate(
  metadata: Record<string, string>,
  iso: string | undefined
): Record<string, string> {
  const next = { ...metadata };
  delete next.itp_expiry_date;
  delete next.itp_warning;
  if (iso) next.itp_expiry_date = isoToRo(iso);
  return next;
}
