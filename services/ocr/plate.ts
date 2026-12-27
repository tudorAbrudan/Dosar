/** Numărul de înmatriculare românesc: județ, 2 cifre (2–3 la București), 3 litere. */
import { foldDiacritics } from './text';

const COUNTIES =
  'AB|AG|AR|BC|BH|BN|BR|BT|BV|BZ|CJ|CL|CS|CT|CV|DB|DJ|GJ|GL|GR|HD|HR|IF|IL|IS|MH|MM|MS|NT|OT|PH|SB|SJ|SM|SV|TL|TM|TR|VL|VN|VS';

/** Trei grupuri: județul, cifrele, literele. */
export const PLATE = `(?<![A-Z0-9])(?:(${COUNTIES})[ \\t-]*(\\d{2})|(B)[ \\t-]*(\\d{2,3}))[ \\t-]*([A-Z]{3})(?![A-Z0-9])`;

export function plateFrom(match: string[] | null): string | undefined {
  return match ? `${match[1] ?? match[3]}-${match[2] ?? match[4]}-${match[5]}` : undefined;
}

/** Cu județ real: „Nr. 15 BL" sau „P.2 80 KW" nu sunt numere de mașină. */
export function extractPlateNumber(text: string): string | undefined {
  return plateFrom(foldDiacritics(text).match(new RegExp(PLATE)));
}
