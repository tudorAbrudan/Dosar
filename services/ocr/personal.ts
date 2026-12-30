import { extractDobFromCnp } from '../ocr';
import { isoToRo } from './certificate';
import { findCnp } from './cnp';
import { readMrz } from './mrz';
import { foldDiacritics, joinDates } from './text';
import type { ExtractResult } from './types';
import { allDates, findDateNear } from './utils';

// ─── BULETIN ─────────────────────────────────────────────────────────────────

const ID_NUMBER = /\b([A-Z]{2})\s*(?:NR\.?\s*)?(\d{6})\b/;

export function extractBuletin(text: string): ExtractResult {
  const plain = joinDates(foldDiacritics(text));
  const mrz = readMrz(text);
  const cnp = findCnp(text) ?? mrz?.cnp;
  const born = mrz?.birthDate ?? (cnp && extractDobFromCnp(cnp));
  const series = mrz?.number?.match(/^([A-Z]{2})(\d{6,7})$/) ?? plain.match(ID_NUMBER);

  const meta = compact({
    cnp,
    birth_date: born && isoToRo(born),
    series: series ? `${series[1]} ${series[2]}` : undefined,
    // Când rândurile MRZ nu se citesc, numele e și sub eticheta lui („Nume/Nom/Last name").
    surname: mrz?.surname ?? nameUnder(text, /^nume\b|last name/i),
    given_names: mrz?.givenNames ?? nameUnder(text, /^prenume\b|first name/i),
    sex: mrz?.sex,
    citizenship: mrz?.nationality === 'ROU' ? 'Română' : undefined,
    place_of_birth: linesAfter(text, /place of birth|loc nast/i, 1),
    address: addressIn(text),
    issuer: plain
      .match(
        /(?:[il]ssued by|emis[ae]? de)[:\s]*([A-Z][^\n\t]{3,60}?)(?=\s*(?:valab|\t|\n|$))/i
      )?.[1]
      .replace(/^\/?\s*(?:delivree par|[il]ssued by)[\/\s]*/i, '')
      .trim(),
  });

  // Pe buletinul vechi, valabilitatea e pe un rând: „07.07.21-28.09.2031".
  const range = plain.match(
    /(\d{2})[./-](\d{2})[./-](\d{2})\s*[-–]\s*(\d{2})[./-](\d{2})[./-](\d{4})/
  );
  const expiry =
    mrz?.expiryDate ??
    (range && `${range[6]}-${range[5]}-${range[4]}`) ??
    findDateNear(text, /valabil[ăa]?\s*p[âa]n[ăa]\s*la|valid\s*until|expir/i);
  const issue = range
    ? `20${range[3]}-${range[2]}-${range[1]}`
    : findDateNear(text, /eliberat|emis[aă]|date of issue/i);

  return { metadata: meta, expiry_date: expiry, issue_date: before(issue, expiry) };
}

function compact(fields: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(fields).filter((e): e is [string, string] => !!e[1]));
}

/** Emiterea e mereu înaintea expirării; altfel e aceeași dată, citită de două ori. */
function before(issue: string | undefined, expiry: string | undefined): string | undefined {
  return issue && expiry && issue >= expiry ? undefined : issue;
}

/** Textul de sub o etichetă tipărită în trei limbi („Domiciliu/Adresse/Address"). */
function linesAfter(text: string, label: RegExp, count: number): string | undefined {
  const lines = text.split('\n').map(l => l.trim());
  const at = lines.findIndex(l => label.test(foldDiacritics(l)));
  if (at < 0) return undefined;
  const found: string[] = [];
  for (const line of lines.slice(at + 1, at + 1 + count)) {
    // Următoarea etichetă, un rând MRZ sau alt câmp: valoarea s-a terminat.
    if (!line || /\/.*\/|<<|valab|emis[ae]? de|^cnp/i.test(foldDiacritics(line))) break;
    found.push(line.replace(/\t+/g, ' '));
  }
  return found.length > 0 ? found.join(', ') : undefined;
}

function nameUnder(text: string, label: RegExp): string | undefined {
  const name = foldDiacritics(linesAfter(text, label, 1) ?? '');
  return /^[A-Z][A-Z' -]{1,60}$/.test(name) ? name : undefined;
}

function addressIn(text: string): string | undefined {
  const under = linesAfter(text, /domiciliu|\baddress\b/i, 3);
  if (under) return under;
  // Eticheta și adresa pe același rând; eticheta în trei limbi nu e o adresă.
  const inline = text.match(/(?:domiciliu|adres[aă])[ ]*:?[ \t]*([^\n/]{10,120})(?:\n|$)/i);
  if (inline) return inline[1].trim().replace(/\s+/g, ' ');
  return text
    .match(/\b(?:str\.|strada|b-dul|bulevardul?|calea|aleea|bd\.)\s*[A-ZĂÂÎȘȚ][^\n]{5,80}/i)?.[0]
    .trim()
    .replace(/\s+/g, ' ');
}

// ─── PAȘAPORT ────────────────────────────────────────────────────────────────

export function extractPasaport(text: string): ExtractResult {
  const mrz = readMrz(text);
  const printed = foldDiacritics(text).match(
    /(?:passport no|pasaport nr|nr\. pasaport)[^\dA-Z\n]*\s*((?:[A-Z]{2})?\d{6,9})\b/i
  );
  const meta = compact({
    series: mrz?.number ?? printed?.[1],
    surname: mrz?.surname,
    given_names: mrz?.givenNames,
    nationality: mrz?.nationality,
    birth_date: mrz ? isoToRo(mrz.birthDate) : undefined,
    sex: mrz?.sex,
  });

  const expiry =
    mrz?.expiryDate ?? findDateNear(text, /valabil[ăa]?\s*p[âa]n[ăa]\s*la|expir/i) ?? undefined;
  const issue = findDateNear(text, /data\s*eliber[aă]ri|eliberat|issue/i);

  return { metadata: meta, expiry_date: expiry, issue_date: before(issue, expiry) };
}

// ─── CERTIFICAT DE BOTEZ ─────────────────────────────────────────────────────

/**
 * Certificat de botez — formular bisericesc cu spații completate de mână.
 * OCR-ul prinde textul tipărit (labelurile) și parțial scrisul de mână.
 * Strategia: ancore pe label-uri tipărite + capturare lacomă până la următorul label.
 */
export function extractCertificatBotez(text: string): ExtractResult {
  const meta: Record<string, string> = {};
  // Colapsăm whitespace-ul multiplu (inclusiv newline-uri) ca să tolerăm OCR
  // care rupe textul certificatului pe linii arbitrare între labeluri.
  const collapsed = text.replace(/\s+/g, ' ');

  // baptism_date: după „în ziua de" și înainte de „s-a săvârșit"
  const baptismDate = collapsed.match(
    /[îi]n\s+ziua\s+de\s+(\d{1,2}[.\/-]\d{1,2}[.\/-]\d{2,4})[^a-z]{0,40}s[-\s]*a\s+s[aă]v[âa]r[șs]it/i
  );
  if (baptismDate) meta['baptism_date'] = baptismDate[1];

  // subject_name: după „fiului/fiicei" până la „a(l) d-lui"
  const subject = collapsed.match(/fiului\s*\/?\s*fiicei\s+(.{3,80}?)\s+a\s*\(?l\)?\s*d[-\s]*lui/i);
  if (subject) meta['subject_name'] = subject[1].trim().replace(/\.+/g, '').trim();

  // baptism_name: după „primind din botez numele" până la „asistând"
  const baptismName = collapsed.match(/primind\s+din\s+botez\s+numele\s+(.{2,60}?)\s+asist[âa]nd/i);
  if (baptismName) meta['baptism_name'] = baptismName[1].trim().replace(/\.+/g, '').trim();

  // godparents: după „asistând ca naș(i)" până la „domiciliat" sau „str."
  const godparents = collapsed.match(
    /asist[âa]nd\s+ca\s+na[sș]i?\s+(.{3,120}?)\s+(?:domicili[ai]t|str\.|nr\.)/i
  );
  if (godparents) meta['godparents'] = godparents[1].trim().replace(/\.+/g, '').trim();

  // church: combină hramul (între ghilimele) cu localitatea
  const churchName = collapsed.match(/(?:Parohia\s+Bisericii[^"„]*["„]([^"”]{3,60})["”])/i);
  const churchLocality = collapsed.match(/din\s+localitatea\s+([A-ZĂÂÎȘȚa-zăâîșț\-]{3,40})/i);
  if (churchName || churchLocality) {
    const parts = [
      churchName ? churchName[1].trim() : null,
      churchLocality ? churchLocality[1].trim() : null,
    ].filter(Boolean);
    if (parts.length > 0) meta['church'] = parts.join(', ');
  }

  // issue_date: după „Drept care s-a eliberat acest certificat astăzi"
  const issue =
    findDateNear(text, /drept\s+care\s+s[-\s]*a\s+eliberat|data\s+eliber[aă]rii/i) ??
    // fallback: ultima dată din text (uneori e doar lângă „PAROH")
    (() => {
      const dates = [...collapsed.matchAll(/\b(\d{2})[.\/-](\d{2})[.\/-](\d{4})\b/g)];
      if (dates.length === 0) return undefined;
      const last = dates[dates.length - 1];
      return `${last[3]}-${last[2]}-${last[1]}`;
    })();

  return { metadata: meta, issue_date: issue };
}

// ─── PERMIS AUTO ─────────────────────────────────────────────────────────────

const LICENCE_CATEGORY = /\b(AM|A1|A2|A|B1|BE|B|C1E|C1|CE|C|D1E|D1|DE|D|TR|TB|TV)\b/g;

/**
 * Permisul are rubrici numerotate (Directiva 2006/126/CE): 1 nume, 2 prenume, 3 naștere, 4a emitere,
 * 4b expirare, 4d CNP, 5 număr, 9 categorii. Fără numărul rubricii, valoarea nu se ghicește.
 */
export function extractPermisAuto(text: string): ExtractResult {
  const plain = joinDates(foldDiacritics(text));
  const rubric = (code: string, value: string): string | undefined =>
    plain.match(new RegExp(`(?:^|[\\s|])${code}[.,]?[ \\t]*(${value})`, 'm'))?.[1].trim();
  const date = (code: string): string | undefined =>
    allDates(rubric(code, '\\d{2}[./-]\\d{2}[./-]\\d{4}') ?? '')[0];

  // Emitere, naștere și expirare: când literele de lângă ele nu se citesc, ordinea lor e tot sigură.
  const dates = allDates(plain);
  const inOrder = dates.length === 3 ? dates : [];
  const born = date('3') ?? inOrder[0];
  const issued = date('4\\s?[aA]') ?? inOrder[1];
  const cats = [...new Set(rubric('9', '[A-Z][A-Z0-9 ,/]*')?.match(LICENCE_CATEGORY) ?? [])];

  return {
    metadata: compact({
      surname: rubric('1', '[A-Z][A-Z -]{1,40}'),
      given_names: rubric('2', '[A-Z][A-Z -]{1,40}'),
      birth_date: born && isoToRo(born),
      cnp: findCnp(text),
      series: rubric('5', '(?=[A-Z0-9]*\\d{5})[A-Z0-9]{6,12}'),
      categories: cats.join(', '),
      obtained_on: obtainedOn(plain, born, issued),
    }),
    expiry_date:
      date('4\\s?[bB]') ?? inOrder[2] ?? findDateNear(text, /valabil[ăa]?\s*p[âa]n[ăa]\s*la/i),
    issue_date: issued ?? findDateNear(text, /data\s*eliber[aă]rii|eliberat/i),
  };
}

/** Vârsta minimă pentru orice categorie (AM); o dată mai veche nu e a unei categorii. */
const YOUNGEST_DRIVER = 16;

/**
 * Când a fost obținută categoria B: rubrica 10, în tabelul de pe verso. Data de pe față (4a) e a cardului și
 * se schimbă la fiecare preschimbare: un șofer de 20 de ani ar părea începător.
 */
function obtainedOn(plain: string, born?: string, issued?: string): string | undefined {
  // Rândul categoriei: „B 15.03.2005 15.03.2030". BE și B1 au rândul lor. Când litera nu se citește, rândul
  // e tot cel dintre B1 și C1: ordinea categoriilor e aceeași pe toate permisele (Directiva 2006/126/CE).
  const row =
    plain.match(/(?:^|[\s|])B[ \t|]+(\d{2}[./-]\d{2}[./-]\d{4})/m) ??
    plain.match(/(?:^|[\s|])B1\b[^\n]*\n[ \t|]*(\d{2}[./-]\d{2}[./-]\d{4})[^\n]*\n[ \t|]*C1\b/m);
  const onRow = row && allDates(row[1])[0];
  if (onRow && (!issued || onRow <= issued)) return isoToRo(onRow);
  if (!born || !issued) return undefined;

  // OCR-ul a despărțit literele de date: e sigur doar dacă toate categoriile au aceeași dată.
  const adult = `${Number(born.slice(0, 4)) + YOUNGEST_DRIVER}${born.slice(4)}`;
  const printed = [...plain.matchAll(/\b\d{2}[./-]\d{2}[./-]\d{4}\b/g)].flatMap(m =>
    allDates(m[0])
  );
  // Data cardului e tipărită pe fiecare față citită, odată cu nașterea; ce rămâne e din tabel.
  let fronts = printed.filter(iso => iso === born).length;
  const inTable = printed.filter(
    iso => iso >= adult && iso <= issued && !(iso === issued && fronts-- > 0)
  );
  return new Set(inTable).size === 1 ? isoToRo(inTable[0]) : undefined;
}
