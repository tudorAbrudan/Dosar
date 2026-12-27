import { CLOUD_NAME } from '@/constants/platformFeatures';
import type { RestoreResult } from '../cloudSync';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Ce a lipsit la restaurare, pentru afișare; null când a venit totul. */
export function describeIncompleteRestore(result: RestoreResult): string | null {
  const parts = [
    result.failedFiles > 0 &&
      `${count(result.failedFiles, 'fișier nu s-a descărcat', 'fișiere nu s-au descărcat')} din ${CLOUD_NAME}. Verifică internetul: Dosar mai încearcă la fiecare deschidere, cât timp backup-ul automat e pornit.`,
    result.missingFiles > 0 &&
      `${count(result.missingFiles, 'fișier nu e', 'fișiere nu sunt')} în backup: documentele apar fără poză.`,
    result.errors.length > 0 &&
      `${count(result.errors.length, 'înregistrare nu a putut fi salvată', 'înregistrări nu au putut fi salvate')}:\n${result.errors.slice(0, 3).join('\n')}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join('\n\n') : null;
}
