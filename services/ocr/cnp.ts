/** Codul numeric personal: 13 cifre, ultima e de control. Un CNP citit greșit nu trece de ea. */
const WEIGHTS = [2, 7, 9, 1, 4, 6, 3, 5, 8, 2, 7, 9];

export function isValidCnp(cnp: string): boolean {
  if (!/^[1-9]\d{12}$/.test(cnp)) return false;
  const rest = WEIGHTS.reduce((sum, w, i) => sum + w * Number(cnp[i]), 0) % 11;
  return Number(cnp[12]) === (rest === 10 ? 1 : rest);
}

/** Primul CNP valid din text, și când OCR-ul îl rupe cu un spațiu. */
export function findCnp(text: string): string | undefined {
  for (const m of text.matchAll(/(?<!\d)[1-9](?: ?\d){12}(?!\d)/g)) {
    const cnp = m[0].replace(/ /g, '');
    if (isValidCnp(cnp)) return cnp;
  }
  return undefined;
}
