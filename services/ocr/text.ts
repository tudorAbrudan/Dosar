/**
 * Textul OCR adus la o formă pe care tiparele o pot recunoaște. ML Kit citește des alt semn pe aceeași
 * literă („Valabilå pånă", „urmätoarei"), iar o dată tipărită rar iese ruptă („19.07.20 16", „08.12,2024").
 */

/** Fără semne pe litere. Lungimea rămâne aceeași, deci pozițiile din text se păstrează. */
export function foldDiacritics(text: string): string {
  return text.normalize('NFC').replace(/[^\x00-\x7f]/g, ch => {
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return base.length === 1 ? base : ch;
  });
}

/** Datele rupte de OCR, lipite la loc: ZZ.LL.AAAA. */
export function joinDates(text: string): string {
  return text
    .replace(/\bO(\d[.,/-]\d{2}[.,/-]\d{2})/g, '0$1')
    .replace(/\b(\d{2})[.,] ?(\d{2})[.,] ?((?:19|20)\d{2})(?!\d)/g, '$1.$2.$3')
    .replace(/\b(\d{2})[.,](\d{2})[.,](19|20) (\d{2})(?!\d)/g, '$1.$2.$3$4');
}
