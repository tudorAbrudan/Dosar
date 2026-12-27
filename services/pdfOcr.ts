/**
 * Extragere text din PDF via render pagini → ML Kit OCR.
 * Folosește modulul nativ PdfRenderer (iOS PDFKit) pentru a converti
 * fiecare pagină în JPEG, apoi rulează ML Kit OCR pe fiecare imagine.
 *
 * Fallback robust pentru orice tip de PDF (scan, encoding custom etc.)
 */

import { extractText } from '@/services/ocr';
import { reconstructLayout } from '@/services/ocrLayout';
import { deleteTemporary } from '@/services/fileUtils';
import * as FileSystem from 'expo-file-system/legacy';
import { EncodingType } from 'expo-file-system/legacy';
import {
  compressImageToBase64ForAi,
  getAiImageProfile,
  type AiImageProfile,
} from '@/services/imageProcessing';
import { isPdfFile } from '@/services/pdfExtractor';
import type { DocumentType } from '@/types';

// Import lazy pentru a evita crash dacă modulul nativ nu e disponibil în build
let _getPdfPageCount: ((filePath: string) => Promise<number>) | null = null;
let _renderPdfPage:
  | ((filePath: string, pageIndex: number, scale: number) => Promise<string>)
  | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mod = require('@/modules/pdf-renderer/src');
  _getPdfPageCount = mod.getPdfPageCount;
  _renderPdfPage = mod.renderPdfPage;
} catch {
  // Modulul nativ PdfRenderer nu e disponibil în acest build
}

const MAX_PAGES = 10; // limităm la primele 10 pagini

/**
 * Paginile PDF au 72 de puncte pe inch, deci scale 3 = 216 DPI. La 1.5 (108 DPI), pe un act scanat într-o
 * pagină A4 rubricile mici nu se mai citeau: un talon din PDF rămânea fără tip și fără date.
 */
const OCR_SCALE = 3;

export interface PdfText {
  text: string;
  /** Același text, așezat pe rânduri după poziție (`reconstructLayout`). */
  layoutText: string;
}

/** Textul unui PDF, redând fiecare pagină ca imagine și rulând ML Kit OCR. Gol dacă nu se poate reda. */
export async function readPdfViaOcr(fileUri: string): Promise<PdfText> {
  const empty = { text: '', layoutText: '' };
  if (!_getPdfPageCount || !_renderPdfPage) {
    console.log('[pdfOcr] modul nativ PdfRenderer indisponibil');
    return empty;
  }

  const uri = fileUri.startsWith('file://') ? fileUri : `file://${fileUri}`;

  let pageCount: number;
  try {
    pageCount = await _getPdfPageCount(uri);
    console.log(`[pdfOcr] ${pageCount} pagini`);
  } catch (e) {
    console.log('[pdfOcr] eroare getPageCount:', e instanceof Error ? e.message : String(e));
    return empty;
  }

  const pagesToProcess = Math.min(pageCount, MAX_PAGES);
  const texts: string[] = [];
  const layouts: string[] = [];

  for (let i = 0; i < pagesToProcess; i++) {
    let imageUri: string | null = null;
    try {
      imageUri = await _renderPdfPage(uri, i, OCR_SCALE);
      const result = await extractText(imageUri);
      if (result.text.trim()) {
        texts.push(result.text.trim());
        layouts.push(reconstructLayout(result.rawBlocks));
        console.log(`[pdfOcr] pagina ${i + 1}: ${result.text.length} chars`);
      }
    } catch (e) {
      console.log(`[pdfOcr] eroare pagina ${i}:`, e instanceof Error ? e.message : String(e));
    } finally {
      // Ștergem imaginea temp după OCR
      if (imageUri) {
        void deleteTemporary(imageUri).catch(() => {});
      }
    }
  }

  const text = texts.join('\n');
  console.log(`[pdfOcr] total ${text.length} chars din ${pagesToProcess} pagini`);
  return { text, layoutText: layouts.join('\n') };
}

/** Rulează `use` pe imaginea unei pagini: fișierul însuși, sau prima pagină a unui PDF, redată temporar. */
export async function withPageImage<T>(
  filePathOrUri: string,
  use: (imageUri: string) => Promise<T>
): Promise<T | null> {
  if (!isPdfFile(filePathOrUri)) return use(filePathOrUri);
  if (!_renderPdfPage) return null;
  const image = await _renderPdfPage(filePathOrUri, 0, OCR_SCALE);
  try {
    return await use(image);
  } finally {
    void deleteTemporary(image).catch(() => {});
  }
}

/**
 * Randează toate paginile unui PDF ca JPEG și returnează array de base64 (pentru export PDF).
 * Paginile care eșuează sunt sărite silențios.
 */
export async function renderAllPdfPagesAsBase64(fileUri: string): Promise<string[]> {
  if (!_getPdfPageCount || !_renderPdfPage) return [];

  const uri = fileUri.startsWith('file://') ? fileUri : `file://${fileUri}`;
  let pageCount = 0;
  try {
    pageCount = await _getPdfPageCount(uri);
  } catch {
    return [];
  }

  const results: string[] = [];
  for (let i = 0; i < pageCount; i++) {
    let imageUri: string | null = null;
    try {
      imageUri = await _renderPdfPage(uri, i, 2.0);
      const base64 = await FileSystem.readAsStringAsync(imageUri, {
        encoding: EncodingType.Base64,
      });
      results.push(base64);
    } catch {
      // pagina nu poate fi randată — continuăm
    } finally {
      if (imageUri) {
        void deleteTemporary(imageUri).catch(() => {});
      }
    }
  }
  return results;
}

/**
 * Randează prima pagină din PDF ca JPEG și returnează base64 (pentru vision AI).
 * Returnează null dacă modulul nativ nu e disponibil sau dacă randarea eșuează.
 */
export async function renderPdfFirstPageForVision(
  fileUri: string,
  profile?: AiImageProfile
): Promise<string | null> {
  if (!_renderPdfPage) return null;

  const uri = fileUri.startsWith('file://') ? fileUri : `file://${fileUri}`;
  let imageUri: string | null = null;
  try {
    // scale 2.0 = ~200 DPI — randare clară pentru AI, dar produce JPEG mare
    // pentru A4 (1654x2338 px). Trecem prin `compressImageToBase64ForAi` care
    // resize-uiește la 2048px width + q=0.8 → payload <1 MB. Necesar pentru
    // iOS NSURLSession care respinge upload-uri mari cu „Network request failed".
    imageUri = await _renderPdfPage(uri, 0, 2.0);
    return await compressImageToBase64ForAi(imageUri, profile);
  } catch (e) {
    console.log('[pdfOcr] renderForVision eroare:', e instanceof Error ? e.message : String(e));
    return null;
  } finally {
    if (imageUri) {
      void deleteTemporary(imageUri).catch(() => {});
    }
  }
}

/**
 * Încarcă o pagină (imagine sau PDF) ca base64 gata de trimis la AI vision.
 *
 * Punct unic de intrare pentru TOATE fluxurile care trimit o pagină la AI —
 * garantează că imaginea trece prin compresie înainte de upload. Citirea brută
 * cu `readAsStringAsync` a fișierului salvat (2048–3072px) triplează payload-ul
 * și tokenii de imagine fără câștig de acuratețe.
 *
 * Returnează `undefined` dacă fișierul nu poate fi citit/randat.
 */
export async function loadPageBase64ForAi(
  filePathOrUri: string,
  docType?: DocumentType
): Promise<string | undefined> {
  const profile = getAiImageProfile(docType);
  try {
    if (isPdfFile(filePathOrUri)) {
      return (await renderPdfFirstPageForVision(filePathOrUri, profile)) ?? undefined;
    }
    return await compressImageToBase64ForAi(filePathOrUri, profile);
  } catch (e) {
    console.log('[pdfOcr] loadPageBase64ForAi eroare:', e instanceof Error ? e.message : String(e));
    return undefined;
  }
}
