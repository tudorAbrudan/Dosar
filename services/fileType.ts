/**
 * Tipul real al unui fișier, din primii lui octeți. Numele nu ajunge: un CKAsset
 * descărcat și un fișier primit prin partajare n-au extensie, iar restul aplicației
 * recunoaște un PDF doar după `.pdf` (`isPdfFile`).
 */
import * as FileSystem from 'expo-file-system/legacy';

export type KnownFileExtension = 'pdf' | 'jpg' | 'png' | 'heic' | 'webp';

/** Un PDF poate avea octeți în plus înaintea antetului; cititoarele îl caută în primii 1024. */
const HEAD_BYTES = 1024;
const HEIF_BRANDS = ['heic', 'heix', 'hevc', 'mif1', 'msf1'];

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let s = '';
  for (let i = start; i < Math.min(end, bytes.length); i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** Extensia după conținut; `null` pentru orice tip pe care aplicația nu-l afișează. */
export function sniffFileExtension(head: Uint8Array): KnownFileExtension | null {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  if (head[0] === 0x89 && ascii(head, 1, 4) === 'PNG') return 'png';
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return 'webp';
  if (ascii(head, 4, 8) === 'ftyp' && HEIF_BRANDS.includes(ascii(head, 8, 12))) return 'heic';
  if (ascii(head, 0, HEAD_BYTES).includes('%PDF-')) return 'pdf';
  return null;
}

/** La fel, pentru un fișier de pe disc; `null` și când nu poate fi citit. */
export async function sniffFileExtensionAt(uri: string): Promise<KnownFileExtension | null> {
  try {
    const b64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
      position: 0,
      length: HEAD_BYTES,
    });
    const bin = globalThis.atob(b64);
    const head = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) head[i] = bin.charCodeAt(i);
    return sniffFileExtension(head);
  } catch {
    return null;
  }
}
