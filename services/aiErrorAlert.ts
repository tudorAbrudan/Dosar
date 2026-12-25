/**
 * aiErrorAlert.ts — un singur mod de a arăta erorile AI utilizatorului.
 *
 * De ce există: mesajele de limită conțin linkul către ghidul „cum îți iei cheie
 * proprie", dar într-un `Alert.alert` nativ textul NU e apăsabil — userul ar
 * trebui să transcrie URL-ul de mână de pe ecran. Aici îl scoatem din text și îl
 * transformăm într-un buton.
 *
 * Folosește-l în locul lui `Alert.alert` pentru ORICE eroare venită din AI, ca
 * mesajul și butoanele să fie identice peste tot (chat, analiză document, OCR).
 */

import { Alert, Linking } from 'react-native';
import { router } from 'expo-router';

import { AI_KEY_GUIDE_URL, humanizeAiError, isAiLimitError } from './aiProvider';

/**
 * Afișează eroarea AI. Când mesajul propune cheia proprie, alerta duce direct acolo.
 * Titlul spune „limită” doar pentru o limită reală: „nelimitat” din textul de îndrumare
 * făcea ca orice defecțiune să apară drept „Limită AI atinsă” (2026-12-25).
 *
 * @param e      Eroarea brută (se trece prin `humanizeAiError`).
 * @param extra  Text adăugat la final (ex. „completează manual câmpurile").
 */
export function showAiErrorAlert(e: unknown, extra?: string): void {
  const msg = humanizeAiError(e);
  const hasGuide = msg.includes(AI_KEY_GUIDE_URL);

  // Linkul iese din corpul mesajului: rămâne doar ca buton, altfel apare de două
  // ori și lungește un text deja lung.
  const body = hasGuide
    ? msg
        .replace(` Ghid pas cu pas: ${AI_KEY_GUIDE_URL}`, '')
        .replace(AI_KEY_GUIDE_URL, '')
        .trimEnd()
    : msg;
  const full = extra ? `${body}\n\n${extra}` : body;

  const buttons = hasGuide
    ? [
        {
          text: 'Pune cheia mea',
          // cross-tab-back-audit-ignore: Setări e un tab; documentul în lucru rămâne în al lui
          onPress: () => router.push('/(tabs)/setari?openAi=cheie'),
        },
        {
          text: 'Deschide ghidul',
          onPress: () => {
            void Linking.openURL(AI_KEY_GUIDE_URL).catch(() => undefined);
          },
        },
        { text: 'Nu acum', style: 'cancel' as const },
      ]
    : [{ text: 'OK' }];

  Alert.alert(
    isAiLimitError(e) ? 'Limita de azi e atinsă' : 'AI nu a putut analiza documentul',
    full,
    buttons
  );
}
