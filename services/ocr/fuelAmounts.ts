/**
 * Litri × preț pe litru = total, pe un bon de carburant. OCR-ul pierde ușor o virgulă („45230 L” în loc
 * de „45,230 L”) sau ia punctul de la mii drept virgulă („1.020,00” → 1,02): prețul pe litru ieșea 0,01.
 */
export interface FuelAmounts {
  liters?: number;
  price?: number;
  priceL?: number;
}

/** RON/L. Raportul capetelor e sub 10, deci o singură mutare a virgulei poate cădea aici. */
const LOCAL_PRICE = { min: 3.5, max: 15 };
/** Sub atât nu costă un litru în nicio monedă folosită la pompă. */
const LOWEST_PRICE = 0.5;
const LITERS = { min: 1, max: 500 };
const TOTAL = { min: 5, max: 9_999 };
const SHIFTS = [10, 100, 1000];

const within = (n: number, r: { min: number; max: number }) => n >= r.min && n <= r.max;
const round = (n: number, decimals: number) => Number(n.toFixed(decimals));

/** Aceeași sumă, cu 2% toleranță pentru rotunjirea prețului afișat. */
const matches = (liters: number, priceL: number, price: number) =>
  Math.abs(liters * priceL - price) <= price * 0.02;

export function isLocalFuelPrice(priceL: number): boolean {
  return within(priceL, LOCAL_PRICE);
}

/**
 * Mută înapoi virgula pierdută, dacă o singură mutare dă un bon posibil. Un raport imposibil care nu se
 * poate repara lasă litrii goi: un câmp de completat, nu o valoare greșită.
 */
export function reconcileFuelAmounts<T extends FuelAmounts>(read: T): T {
  const { liters, price, priceL } = read;
  if (!liters || !price) return read;
  const agrees = (l: number, total: number) =>
    priceL ? matches(l, priceL, total) : isLocalFuelPrice(total / l);

  if (priceL ? agrees(liters, price) : price / liters >= LOWEST_PRICE) return read;

  const fixed = SHIFTS.flatMap(shift => [
    { liters: round(liters / shift, 3), price },
    { liters, price: round(price * shift, 2) },
  ]).filter(f => within(f.liters, LITERS) && within(f.price, TOTAL) && agrees(f.liters, f.price));
  if (fixed.length === 1) return { ...read, ...fixed[0] };

  return price / liters < LOWEST_PRICE ? { ...read, liters: undefined } : read;
}
