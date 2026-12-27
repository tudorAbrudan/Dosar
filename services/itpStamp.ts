/**
 * Data ITP de pe ștampila talonului, citită de AI din tabelul de inspecții decupat și mărit.
 * Rezultatul rămâne „de verificat" până îl confirmă omul (vezi ITP_REVIEW_KEY).
 */
import * as ImageManipulator from 'expo-image-manipulator';
import { extractFirstJsonObject } from './aiOcrMapper';
import { sendAiRequestWithImage } from './aiProvider';
import { deleteTemporary } from './fileUtils';
import { cropImageToBase64ForAi } from './imageProcessing';
import { extractText } from './ocr';
import { itpTableRegion } from './ocr/itpRegion';

/** Lățimea la care cifrele scrise de mână au ~100 px: sub ea, un 6 și un 0 arată la fel. */
const TABLE_WIDTH = 1400;

const SYSTEM_PROMPT =
  'Citești date scrise de mână pe acte românești. Răspunzi EXCLUSIV cu JSON valid, fără text suplimentar.';

// Fără o dată de exemplu: pe o poză neclară, AI-ul o întorcea pe aceea.
const PROMPT = `Imaginea e tabelul „INSPECȚII TEHNICE PERIODICE" de pe anexa unui talon românesc. Prima coloană e „Data următoarei inspecții tehnice".

Primul rând are de obicei data tipărită. Rândurile de sub el sunt completate de mână la fiecare inspecție, cu pixul, lângă sau peste o hologramă. O dată scrisă de mână ocupă adesea trei linii în ACELAȘI rând al tabelului: ziua, sub ea luna, sub ea anul din două cifre. Celelalte coloane (stația, ștampila, semnătura) nu conțin data.

Trece fiecare rând completat al tabelului, de sus în jos, cu data lui întreagă. Rândurile goale nu se trec. Nu ghici: dacă o cifră nu se vede clar, pune "sure": false la acel rând.

{"rows":[{"date":"ZZ.LL.AA","handwritten":true,"sure":true}]}`;

/** Ultima inspecție din tabel, AAAA-LL-ZZ; undefined dacă rândul ei nu se poate citi sigur. */
export function parseItpRows(response: string): string | undefined {
  const parsed = extractFirstJsonObject(response) as { rows?: unknown } | null;
  if (!Array.isArray(parsed?.rows)) return undefined;
  const last = parsed.rows[parsed.rows.length - 1] as
    | { date?: unknown; sure?: unknown }
    | undefined;
  // O ștampilă mai veche, citită bine, nu ține loc de ultima.
  if (typeof last?.date !== 'string' || last.sure === false) return undefined;
  const m = last.date.match(/^(\d{1,2})[.\/\s-]+(\d{1,2})[.\/\s-]+((?:20)?\d{2})\.?$/);
  if (!m) return undefined;
  const iso = `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : undefined;
}

export interface ItpStampReading {
  /** Tabelul a fost găsit în poză (altfel nu s-a trimis nimic). */
  found: boolean;
  /** AAAA-LL-ZZ */
  date?: string;
}

export async function readItpStamp(imageUri: string): Promise<ItpStampReading> {
  // Copia are orientarea aplicată: OCR-ul și decuparea folosesc aceleași coordonate.
  const upright = await ImageManipulator.manipulateAsync(imageUri, [], {
    compress: 1,
    format: ImageManipulator.SaveFormat.JPEG,
  });
  try {
    const { rawBlocks } = await extractText(upright.uri);
    const region = itpTableRegion(rawBlocks, upright);
    if (!region) return { found: false };

    const table = await cropImageToBase64ForAi(upright.uri, region, TABLE_WIDTH);
    const response = await sendAiRequestWithImage(
      SYSTEM_PROMPT,
      PROMPT,
      table,
      'image/jpeg',
      300,
      'high'
    );
    return { found: true, date: parseItpRows(response) };
  } finally {
    void deleteTemporary(upright.uri).catch(() => {});
  }
}
