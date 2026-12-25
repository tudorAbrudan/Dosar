import { extractPlateNumber } from '../ocr';
import type { ExtractResult } from './types';
import { certificateFields, isoToRo, readCertificateCodes } from './certificate';
import { findDateNear, findPolicyPeriod, mmYyyyToSortKey } from './utils';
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
  const itpIso = findItpDate(text, printed) ?? findItpDate(layoutText, printed);
  if (itpIso) meta['itp_expiry_date'] = isoToRo(itpIso);

  // Data documentului = emiterea certificatului (I.1), nu prima înmatriculare (B).
  return {
    metadata: meta,
    expiry_date: itpIso,
    issue_date: codes.issuedOn ?? codes.registeredOn,
  };
}

/** Data următoarei inspecții tehnice, din tabelul de pe anexă. */
function findItpDate(text: string, after = ''): string | undefined {
  // Data completă de sub eticheta tabelului; la mai multe rânduri, ultima inspecție e cea mai târzie.
  const table = text.match(/data\s+urm[\s\S]*/i)?.[0] ?? '';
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

// ─── RCA ─────────────────────────────────────────────────────────────────────

export function extractRca(text: string): ExtractResult {
  const meta: Record<string, string> = {};

  // Nr. poliță — pattern extins:
  const policyPatterns = [
    /(?:poli[tț][aă]|contract|serie[:\s]+nr\.?)\s*[:\s]+([A-Z0-9][A-Z0-9\-\/]{4,35})/i,
    /\b(RO\/?[A-Z0-9]{2,6}[A-Z0-9\-\/]{3,25})\b/,
  ];
  for (const p of policyPatterns) {
    const m = text.match(p);
    if (m) {
      meta['policy_number'] = m[1].trim();
      break;
    }
  }

  // Asigurator — mai întâi din text, fallback din nr. poliță
  const insurerFromText = detectInsurer(text);
  if (insurerFromText) {
    meta['insurer'] = insurerFromText;
  } else if (meta['policy_number']) {
    const insurerFromPolicy = detectInsurerFromPolicyNumber(meta['policy_number']);
    if (insurerFromPolicy) meta['insurer'] = insurerFromPolicy;
  }

  // Nr. înmatriculare
  const plate = extractPlateNumber(text);
  if (plate) meta['plate'] = plate;

  // Marcă / model vehicul
  const marcaModelPatterns = [
    /(?:marc[aă](?:\s*\/\s*model)?|tip\s*vehicul|autoturism)\s*[:\s]+([A-Z][A-Za-zĂÂÎȘȚăâîșț0-9\s\-]{2,30})/i,
    /(?:marca)\s*[:\s]+([A-Z][A-Za-z\s\-]{2,20})/i,
  ];
  for (const p of marcaModelPatterns) {
    const m = text.match(p);
    if (m) {
      meta['marca_model'] = m[1].trim().slice(0, 40);
      break;
    }
  }

  // Prima de asigurare — caută suma totală de plată
  const primaPatterns = [
    /prim[aă]\s*(?:de\s*asigurare|total[aă])?\s*[:\s]+(\d+[.,]\d{2})/i,
    /total\s*(?:de\s*plat[aă])?\s*[:\s]+(\d+[.,]\d{2})\s*(?:RON|ron|lei)/i,
    /de\s*plat[aă]\s*[:\s]+(\d+[.,]\d{2})/i,
  ];
  for (const p of primaPatterns) {
    const m = text.match(p);
    if (m) {
      meta['prima'] = m[1].replace(',', '.');
      break;
    }
  }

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

// ─── ITP ─────────────────────────────────────────────────────────────────────

export function extractItp(text: string): ExtractResult {
  const meta: Record<string, string> = {};

  const plate = extractPlateNumber(text);
  if (plate) meta['plate'] = plate;

  const expiry = findDateNear(text, /valabil[ăa]?\s*p[âa]n[ăa]\s*la|urm[aă]toarea\s*inspec[tț]ie/i);
  const issue = findDateNear(text, /data\s*inspec[tț]iei?/i);

  return { metadata: meta, expiry_date: expiry, issue_date: issue };
}

// ─── VIGNETĂ ─────────────────────────────────────────────────────────────────

export function extractVigneta(text: string): ExtractResult {
  const meta: Record<string, string> = {};

  const plate = extractPlateNumber(text);
  if (plate) meta['plate'] = plate;

  const expiry = findDateNear(text, /valabil[ăa]?\s*p[âa]n[ăa]\s*la|expiră/i);
  const issue = findDateNear(text, /data\s*emit|data\s*[îi]nregistr[aă]rii/i);

  return { metadata: meta, expiry_date: expiry, issue_date: issue };
}

// ─── CASCO ───────────────────────────────────────────────────────────────────

export function extractCasco(text: string): ExtractResult {
  const meta: Record<string, string> = {};

  const policy = text.match(/(?:poli[tț][aă]|contract|nr\.?)\s*[:\s]+([A-Z0-9\-\/]{5,30})/i);
  if (policy) meta['policy_number'] = policy[1].trim();

  const insurer = detectInsurer(text);
  if (insurer) meta['insurer'] = insurer;

  const plate = extractPlateNumber(text);
  if (plate) meta['plate'] = plate;

  const expiry = findDateNear(text, /valabil[ăa]?\s*p[âa]n[ăa]\s*la|perioad[aă].*la/i);
  const issue = findDateNear(text, /data\s*emit|[îi]ncepere/i);

  return { metadata: meta, expiry_date: expiry, issue_date: issue };
}
