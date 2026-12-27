import { todayIso } from '../localDate';
import { MONEY, amountAfter } from './money';
import type { ExtractResult } from './types';
import { certificateFields, isoToRo, readCertificateCodes } from './certificate';
import { extractPlateNumber } from './plate';
import { foldDiacritics, joinDates } from './text';
import {
  allDates,
  findDateNear,
  findInspectionPeriod,
  findPolicyPeriod,
  mmYyyyToSortKey,
} from './utils';
import { detectInsurer, detectInsurerFromPolicyNumber } from './insurers';

// ─── TALON (Certificat de Înmatriculare) ─────────────────────────────────────
// IMPORTANT: talonul NU expiră. expiry_date = data ITP din ștampila RAR.

export function extractTalonDoc(text: string, layoutText = ''): ExtractResult {
  const codes = readCertificateCodes(text, layoutText);
  const meta = certificateFields('talon', text, layoutText);
  // Rubrica A lipită de alt text: rămâne căutarea după formatul numărului.
  const plate = meta['plate'] ?? extractPlateNumber(text);
  if (plate) meta['plate'] = plate;

  // Inspecția următoare e mereu după emiterea talonului: o dată mai veche e a altei rubrici.
  const printed = [codes.firstRegistration, codes.registeredOn, codes.issuedOn]
    .filter((d): d is string => !!d)
    .sort()
    .pop();
  const itpIso = itpDateFromText([text, layoutText], printed);
  if (itpIso) meta['itp_expiry_date'] = isoToRo(itpIso);

  // Data documentului = emiterea certificatului (I.1), nu prima înmatriculare (B).
  return {
    metadata: meta,
    expiry_date: itpIso,
    issue_date: codes.issuedOn ?? codes.registeredOn,
  };
}

/**
 * Scadența ITP care se poate citi din text, pe telefon. O dată trecută nu se întoarce: sub ea sunt
 * ștampilele următoare, scrise de mână, pe care OCR-ul nu le citește. Mai bine de completat decât
 * „ITP expirat" la o mașină cu inspecția făcută.
 */
export function itpDateFromText(texts: string[], after = ''): string | undefined {
  const dates = texts
    .map(text => findItpDate(joinDates(text), after))
    .filter((iso): iso is string => !!iso && iso >= todayIso());
  return dates.sort().pop();
}

/** Data următoarei inspecții tehnice, din tabelul de pe anexă. */
function findItpDate(text: string, after: string): string | undefined {
  // Data completă de sub eticheta tabelului; la mai multe rânduri, ultima inspecție e cea mai târzie.
  const table =
    text.match(/data\s+urm[\s\S]*|inspec\S{1,4}\s*tehnice\s*periodice[\s\S]*/i)?.[0] ?? '';
  const full = [
    ...table.matchAll(/(0[1-9]|[12]\d|3[01])[.\/-](0[1-9]|1[0-2])[.\/-](20\d{2})(?!\d)/g),
  ]
    .map(m => `${m[3]}-${m[2]}-${m[1]}`)
    .filter(iso => iso > after);
  if (full.length > 0) return full.sort()[full.length - 1];

  // Altfel luna și anul de pe ștampilă, lângă ITP / RAR. Nu și „12.2027" din mijlocul unei date complete.
  // Fără fallback pe LL/AAAA „orfane": pe talon prindea orice dată, iar maximul devenea scadența ITP.
  const month = '(?<!\\d[.\\/-]?)(0[1-9]|1[0-2])\\s*[.\\/\\s]\\s*(20\\d{2})';
  const stamp = 'ITP|INSPEC[TȚ]IE|RAR';
  const best = [
    ...text.matchAll(new RegExp(`(?:${stamp})[^\\n]{0,30}\\n?\\s*${month}`, 'gi')),
    ...text.matchAll(new RegExp(`${month}\\s*[^\\n]{0,20}(?:${stamp})`, 'gi')),
  ].reduce<RegExpMatchArray | undefined>(
    (max, m) => (!max || mmYyyyToSortKey(m[1], m[2]) > mmYyyyToSortKey(max[1], max[2]) ? m : max),
    undefined
  );
  if (!best) return undefined;
  const lastDay = new Date(Number(best[2]), Number(best[1]), 0).getDate();
  return `${best[2]}-${best[1]}-${String(lastDay).padStart(2, '0')}`;
}

// ─── CARTE AUTO (CIV) ────────────────────────────────────────────────────────

export function extractCarteAuto(text: string, layoutText = ''): ExtractResult {
  // CIV nu expiră și nu conține placa (placa e doar pe talon).
  return { metadata: certificateFields('carte_auto', text, layoutText) };
}

// ─── RCA / CASCO ─────────────────────────────────────────────────────────────

/** Ce au în comun polițele auto: număr, asigurător, mașină, primă și perioadă. */
function readCarPolicy(text: string): ExtractResult {
  const meta: Record<string, string> = {};
  const plain = foldDiacritics(text);

  // Numărul poliței are mereu cifre: „ASIGURARE SA ROMANIA" nu e unul.
  const number = '(?=[A-Z0-9/-]*\\d{3})[A-Z0-9][A-Z0-9/-]{4,35}';
  const split = plain.match(/\bseria[:\s]+([A-Z]{2}[A-Z0-9/]{0,15})\s+nr\.?[:\s]+(\d{6,12})\b/i);
  const policy = split
    ? `${split[1]} ${split[2]}`
    : (plain.match(
        new RegExp(`(?:polita|contract\\w*|serie)[:\\s]+(?:nr\\.?[:\\s]*)?(${number})`, 'i')
      ) ??
        plain.match(
          new RegExp(`\\b(RO(?=[A-Z0-9/-]*\\d{3})/?[A-Z0-9]{2,6}[A-Z0-9/-]{3,25})\\b`)
        ))?.[1].trim();
  if (policy) meta['policy_number'] = policy.toUpperCase();

  // Asigurator: mai întâi din text, altfel din prefixul numărului de poliță.
  const insurer = detectInsurer(plain) ?? (policy && detectInsurerFromPolicyNumber(policy));
  if (insurer) meta['insurer'] = insurer;

  const plate = extractPlateNumber(text);
  if (plate) meta['plate'] = plate;

  const car = text.match(
    /(?:marc[aă](?:[ ]*[\/,][ ]*(?:model|tip))?|tip[ ]*vehicul|auto(?:turism|vehicul))[ ]*[:\t][ \t]*([A-Z][A-Za-zĂÂÎȘȚăâîșț0-9 \-]{2,30})/i
  );
  if (car) meta['marca_model'] = car[1].trim();

  const prima =
    amountAfter(plain, ['prima\\s*(?:de\\s*asigurare|totala)?']) ??
    amountAfter(plain, ['\\btotal\\s*(?:de\\s*plata)?'], { money: `${MONEY}\\s*(?:RON|lei)` }) ??
    amountAfter(plain, ['de\\s*plata']);
  if (prima) meta['prima'] = prima;

  const period = findPolicyPeriod(text);
  const expiry =
    period?.to ??
    findDateNear(text, /valabil[ăa]?\s*p[âa]n[ăa]\s*la|data\s*expir|p[âa]n[ăa]\s*la/i);
  // Emiterea e de obicei înaintea începutului: nu ține loc de „valabil de la".
  const issue = findDateNear(text, /data\s*(?:emit|[îi]nchei|eliber)|emis[ăa]?\s*(?:la|[îi]n)/i);
  const start =
    period?.from ??
    findDateNear(
      text,
      /[îi]ncep(?:e|ere|ut)\S*\s*(?:de\s*)?(?:valabilit|risc)|valabil[ăa]?\s*de\s*la/i
    );
  if (start && start !== expiry) meta['valid_from'] = isoToRo(start);

  return { metadata: meta, expiry_date: expiry, issue_date: issue };
}

export function extractRca(text: string): ExtractResult {
  return readCarPolicy(text);
}

/** Pe CASCO sunt și scadențele ratelor: perioada poliței se recunoaște după lungime, nu după locul ei. */
export function extractCasco(text: string): ExtractResult {
  return readCarPolicy(text);
}

// ─── ITP ─────────────────────────────────────────────────────────────────────

export function extractItp(text: string): ExtractResult {
  const meta: Record<string, string> = {};

  const plate = extractPlateNumber(text);
  if (plate) meta['plate'] = plate;

  const period = findInspectionPeriod(text);
  const expiry =
    findDateNear(text, /valabil[ăa]?\s*p[âa]n[ăa]\s*la|urm[aă]toare\w*\s*inspec/i) ?? period?.to;
  const issue = findDateNear(text, /data\s*inspec[tț]i/i) ?? period?.from;

  return {
    metadata: meta,
    expiry_date: expiry,
    issue_date: issue === expiry ? period?.from : issue,
  };
}

// ─── VIGNETĂ ─────────────────────────────────────────────────────────────────

export function extractVigneta(text: string): ExtractResult {
  const meta: Record<string, string> = {};

  const plate = extractPlateNumber(text);
  if (plate) meta['plate'] = plate;

  // Pe rovinietă sunt doar emiterea, începutul și sfârșitul: ultima dată e expirarea.
  const dates = allDates(text);
  const expiry =
    findDateNear(text, /valabil[ăa]?\s*p[âa]n[ăa]\s*la|expir[ăa]/i) ??
    (dates.length >= 2 ? dates[dates.length - 1] : undefined);
  const issue = findDateNear(text, /data\s*emit|data\s*[îi]nregistr[aă]rii/i);

  return { metadata: meta, expiry_date: expiry, issue_date: issue };
}
