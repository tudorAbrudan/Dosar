/**
 * Codul QR al Cărții Verzi, tipărit pe orice poliță RCA românească: un JSON BAAR (`qrv: v1.*`), același
 * la toți asigurătorii. Același format ca în Asigra (`GreenCardQrParser`), cu aceleași reguli: valorile
 * lipsă vin ca `""`, `null` sau `"-"`, iar ce nu e plauzibil se aruncă.
 *
 * Codul conține și numele, adresa, telefonul și șoferii (cu CNP). Nu le citim: nu au un câmp în fișa
 * poliței, deci nu se păstrează nicăieri.
 */
import { detectInsurer, detectInsurerFromPolicyNumber } from './insurers';
import { isoToRo } from './certificate';

export interface GreenCard {
  /** AAAA-LL-ZZ */
  validFrom?: string;
  /** AAAA-LL-ZZ */
  validTo?: string;
  policyNumber?: string;
  insurer?: string;
  plate?: string;
  vin?: string;
  make?: string;
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const clean = String(value).trim();
  return clean && clean !== '-' ? clean : undefined;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** `zz-ll-aaaa` (ce scriu asigurătorii), `zz.ll.aaaa` sau `aaaa-ll-zz` → AAAA-LL-ZZ. */
function isoDate(value: unknown): string | undefined {
  const raw = text(value) ?? '';
  const ro = raw.match(/^(\d{2})[./-](\d{2})[./-](\d{4})$/);
  const iso = ro ? `${ro[3]}-${ro[2]}-${ro[1]}` : raw;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : undefined;
}

function compact(value: unknown, pattern: RegExp): string | undefined {
  const clean = (text(value) ?? '').replace(/[\s-]+/g, '').toUpperCase();
  return pattern.test(clean) ? clean : undefined;
}

/** null = alt cod QR (site, plată, bon), nu o Carte Verde. */
export function parseGreenCard(raw: string): GreenCard | null {
  let parsed: unknown;
  try {
    // Unii asiguratori pun BOM la început și rânduri noi în valori, invalide în JSON.
    // eslint-disable-next-line no-control-regex
    parsed = JSON.parse(
      raw
        .replace(/^\uFEFF/, '')
        .replace(/[\x00-\x1F\x7F]+/g, ' ')
        .trim()
    );
  } catch {
    return null;
  }
  const data = record(parsed);
  const validity = record(data.p3);
  const card = record(data.p4);
  const title = (text(data.p1) ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const titled = /CARTE VERDE|GREEN CARD|MOTOR INSURANCE CARD/.test(title);
  const structured = !!data.p3 && !!data.p4 && ('p5' in data || 'p6' in data);
  if (!/^v?1\./i.test(text(data.qrv) ?? '') || !(titled || (!title && structured))) return null;

  const number = text(card.p43);
  const company = text(data.p13);
  // Unii asigurători pun la număr doar țara („RO"): un număr de poliță are cifre.
  const policyNumber = number && /\d{4,}/.test(number) ? number : undefined;
  const result: GreenCard = {
    validFrom: isoDate(validity.p31),
    validTo: isoDate(validity.p32),
    policyNumber,
    insurer:
      (company && (detectInsurer(company) ?? company.split(',')[0].trim())) ??
      (policyNumber && detectInsurerFromPolicyNumber(policyNumber)),
    plate: compact(data.p5, /^[A-Z0-9]{2,10}$/),
    vin: compact(data.p6, /^[A-HJ-NPR-Z0-9]{17}$/),
    make: text(data.p9),
  };
  return Object.fromEntries(Object.entries(result).filter(([, v]) => v !== undefined)) as GreenCard;
}

/** Cartea Verde → câmpurile documentului RCA din `types/documentFields.ts`. */
export function greenCardFields(card: GreenCard): Record<string, string> {
  const plate = card.plate?.match(/^([A-Z]{1,2})(\d{2,3})([A-Z]{3})$/);
  const fields: Record<string, string | undefined> = {
    policy_number: card.policyNumber,
    insurer: card.insurer,
    plate: plate ? `${plate[1]}-${plate[2]}-${plate[3]}` : card.plate,
    valid_from: card.validFrom && isoToRo(card.validFrom),
    marca_model: card.make,
  };
  return Object.fromEntries(Object.entries(fields).filter((e): e is [string, string] => !!e[1]));
}
