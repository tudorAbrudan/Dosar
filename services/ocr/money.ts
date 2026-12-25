/**
 * Sume din textul OCR, în formatele de pe documente: „1.234,56”, „1 234,56”, „1,234.56”,
 * „1234.56”, „59,50”.
 *
 * Tiparul vechi `\d+[.,]\d{2}` citea „1.234,56” ca 1.23 lângă o etichetă și ca 234.56
 * înaintea monedei.
 */

const GROUPED = String.raw`\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+`;

/** Grup de captură pentru o sumă cu bani („1.234,56”). */
export const MONEY = String.raw`(${GROUPED}[.,]\d{2}|\d+[.,]\d{2})(?!\d)`;

/** Ca {@link MONEY}, dar banii pot lipsi („1.234”, „50”). */
export const MONEY_OR_WHOLE = String.raw`(${GROUPED}(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d])`;

/** Fără spațiu între mii: lângă monedă, „2 234,56 lei” poate fi cantitate urmată de preț. */
const MONEY_UNLABELED = String.raw`(?:^|[^\d.,])(\d{1,3}(?:[.,]\d{3})+[.,]\d{2}|\d+[.,]\d{2})`;

/** Prima sumă urmată de monedă, când nicio etichetă nu s-a potrivit. */
export function amountBeforeCurrency(text: string, currency = 'RON|LEI|EUR'): string | undefined {
  const m = text.match(new RegExp(`${MONEY_UNLABELED}\\s*(?:${currency})`, 'i'));
  return m ? normalizeAmount(m[1]) : undefined;
}

/** „1.234,56” → „1234.56”. Ultimul separator e zecimal doar dacă are una sau două cifre după. */
export function normalizeAmount(raw: string): string {
  const decimals = raw.match(/[.,](\d{1,2})$/);
  const whole = (decimals ? raw.slice(0, decimals.index) : raw).replace(/\D/g, '');
  return decimals ? `${whole}.${decimals[1]}` : whole;
}

/** Suma de după o etichetă; `pick: 'last'` sare peste subtotaluri. */
export function amountAfter(
  text: string,
  labels: string[],
  { money = MONEY, pick = 'first' }: { money?: string; pick?: 'first' | 'last' } = {}
): string | undefined {
  for (const label of labels) {
    const matches = [...text.matchAll(new RegExp(`(?:${label})\\s*[:\\s]+${money}`, 'gi'))];
    const m = pick === 'last' ? matches[matches.length - 1] : matches[0];
    if (m) return normalizeAmount(m[1]);
  }
  return undefined;
}
