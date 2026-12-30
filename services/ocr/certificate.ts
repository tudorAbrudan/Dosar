/**
 * Rubricile codificate ale talonului (certificatul de înmatriculare) și ale cărții de identitate a
 * vehiculului (CIV), citite după codul tipărit lângă valoare. Definițiile: Ordinul MAI 1454/2006.
 *
 * Citirea e deterministă, pentru că rubricile vecine se confundă ușor: F.1 (masa maximă) cu G (masa
 * în serviciu), B (prima înmatriculare) cu I (înmatricularea curentă) și I.1 (emiterea talonului).
 * Ce se citește aici are întâietate față de AI, care completează doar golurile.
 *
 * Seria CIV e la rubrica Y doar pe taloanele vechi. Pe cele noi nu e tipărită: numărul de jos
 * („C01234567J") e al certificatului, nu al CIV-ului.
 */
import type { DocumentType } from '@/types';
import { findVin, repairVin, vinProblem } from '../vin';
import { PLATE, extractPlateNumber, plateFrom } from './plate';
import { foldDiacritics, joinDates } from './text';

export interface CertificateCodes {
  /** A */
  plate?: string;
  /** B, AAAA-LL-ZZ: prima înmatriculare a vehiculului, oriunde */
  firstRegistration?: string;
  /** I, AAAA-LL-ZZ: înmatricularea la care se referă certificatul */
  registeredOn?: string;
  /** I.1, AAAA-LL-ZZ: emiterea certificatului */
  issuedOn?: string;
  /** D.1 */
  brand?: string;
  /** D.3 */
  model?: string;
  /** E */
  vin?: string;
  /** F.1 */
  maxMass?: string;
  /** G sau „Masa proprie" de la Observații, cea mai mare: ca să nu fie luată drept masă maximă */
  serviceMass?: string;
  /** J */
  category?: string;
  /** K */
  approval?: string;
  /** P.1 */
  engineCc?: string;
  /** P.2 */
  powerKw?: string;
  /** P.3 */
  fuel?: string;
  /** R */
  color?: string;
  /** S.1 */
  seats?: string;
  /** Y (talon vechi) sau eticheta de pe CIV */
  civSeries?: string;
  /** „Anul fabricației", doar dacă e scris pe document */
  year?: string;
}

/** OCR-ul amestecă litere chirilice identice la formă („В 28.02.2019"). */
const CYRILLIC: Record<string, string> = {
  А: 'A',
  В: 'B',
  С: 'C',
  Е: 'E',
  Н: 'H',
  І: 'I',
  К: 'K',
  М: 'M',
  О: 'O',
  Р: 'P',
  Ѕ: 'S',
  Т: 'T',
  У: 'Y',
  Х: 'X',
};

/** Cod cu cifră, tolerant la punctul și cifra 1 citite greșit („F1", „F.l", „F 1"). */
const numbered = (letter: string, digit: number): string =>
  `${letter}\\s?[.,]?\\s?${digit === 1 ? '[1lI]' : digit}`;

const DATE = '(\\d{2})[.\\/-](\\d{2})[.\\/-](\\d{4})';
/** Unde se termină o valoare text: alt cod de rubrică pe același rând sau altă coloană. */
const NEXT_CODE =
  '(?=\\s*$|\\t|\\s{2,}|\\s*\\||\\s+(?:[A-Z]\\s?[.,]\\s?\\d|[BI]\\s+\\d{2}[.\\/-]|G\\s+\\d{3}|[HQ](?:\\s|$)|[EKRYZ]\\s+\\S{4}))';

function toIso(day: string, month: string, year: string): string | undefined {
  const iso = `${year}-${month}-${day}`;
  const date = new Date(`${iso}T00:00:00Z`);
  const real = !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso);
  return real && Number(year) >= 1950 && Number(year) <= 2100 ? iso : undefined;
}

export function isoToRo(iso: string): string {
  return iso.split('-').reverse().join('.');
}

function cleanLines(text: string): string[] {
  return joinDates(text.replace(/[АВСЕНІКМОРЅТУХ]/g, ch => CYRILLIC[ch]))
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
}

/** Rând cu un singur cod, fără valoare. */
const LONE_CODE = /^(?:[A-Z]|[A-Z]\s?[.,]\s?\d{1,2}(?:[.,]\d)?)\.?:?$/;

/**
 * Valoarea unei rubrici: întâi pe același rând cu codul, în toate textele; apoi pe rândul următor, dar
 * numai dacă rândul de dinaintea codului nu e și el un cod singur. Când OCR-ul listează întâi codurile
 * și apoi valorile („P.1 / F.1 / 2287 / 3500"), nu se știe care e a cui: mai bine nimic decât greșit.
 */
function valueOf(sources: string[][], code: string, value: string, label = ''): string[] | null {
  // Un tab desparte coloanele: ce e după el nu e lipit de cod, deci poate fi al altei rubrici. Doar după
  // eticheta scrisă întreagă (pe CIV), valoarea e în coloana următoare.
  const gap = '[^\\S\\t]*';
  const head = `(?:${code})\\.?${gap}:?${gap}${label ? `(?:(?:${label})\\t?)?` : ''}`;
  const inline = new RegExp(`(?:^|[\\s|])${head}${gap}(?:${value})`);
  for (const lines of sources) {
    for (const line of lines) {
      const match = line.match(inline);
      if (match) return match;
    }
  }
  const alone = new RegExp(`(?:^|[\\s|])${head}$`);
  const start = new RegExp(`^(?:${value})`);
  for (const lines of sources) {
    for (let i = 0; i < lines.length - 1; i++) {
      const before = lines[i - 1] ?? '';
      // Nici când valoarea poate fi și cea de deasupra („28.02.2019 / B / 18.12.2025").
      if (!alone.test(lines[i]) || LONE_CODE.test(before) || start.test(before)) continue;
      const match = lines[i + 1].match(start);
      if (match) return match;
    }
  }
  return null;
}

function numberIn(match: string[] | null, min: number, max: number): string | undefined {
  const n = Number(match?.[1]);
  return match && n >= min && n <= max ? String(n) : undefined;
}

function dateIn(match: string[] | null): string | undefined {
  return match ? toIso(match[1], match[2], match[3]) : undefined;
}

function textIn(match: string[] | null): string | undefined {
  const value = match?.[1].replace(/\s+/g, ' ').trim();
  // O etichetă rămasă fără valoare („D.1 Marca") nu e o valoare.
  return value && !/^(?:marca|tipul|denumire|culoare|combustibil|categori)/i.test(value)
    ? value
    : undefined;
}

/**
 * @param texts același document citit în mai multe feluri (textul brut și cel așezat pe rânduri), în
 *   ordinea încrederii
 */
export function readCertificateCodes(...texts: string[]): CertificateCodes {
  const sources = texts.filter(Boolean).map(cleanLines);
  const all = sources.map(lines => lines.join('\n')).join('\n');

  // Numărul e tipărit și pe anexă: ajută când rubrica A e citită greșit („CI-10-ABC").
  const plate = plateFrom(valueOf(sources, 'A', PLATE)) ?? extractPlateNumber(all);
  const categoryCode = '(M[1-3Il]|N[1-3Il]|O[1-4]|L[1-7]e)(?![A-Za-z0-9])';
  const category =
    valueOf(sources, 'J', `[^\\t|]*?(?:^|\\b)${categoryCode}`, 'Categoria[^:\\t]*:?')?.[1] ??
    // OCR-ul pune uneori valoarea înaintea literei J: „AUTOTURISM M1" se recunoaște și singur.
    all.match(
      new RegExp(`^(?:AUTO|MOTO|MOPED|REMORC|SEMIREMORC|TRACTOR)[^\\n\\d]*\\s${categoryCode}`, 'm')
    )?.[1];
  const seats = valueOf(sources, numbered('S', 1), '(\\d{1,2})(?!\\d)', 'Num[^\\d\\t]{0,40}');
  const civ =
    valueOf(sources, 'Y', '([A-Z0])\\s?([\\dIlO]{6,7})(?![A-Za-z0-9])') ??
    all.match(/\b(?:seria(?:\s+(?:CIV|c[aă]r[tț]ii))?|CIV)\s*:?\s*([A-Z])\s?(\d{6,7})(?!\d)/i);
  const approval = all.match(/\b(e\s?[0-9l]{1,2}\*[0-9A-Z/]+\*[0-9A-Z]+(?:\*[0-9A-Z]+)?)/i)?.[1];
  const year = all.match(/An(?:ul)?\s+(?:de\s+)?fabrica\S*\s*:?\s*((?:19[5-9]|20\d)\d)\b/i)?.[1];

  const codes: CertificateCodes = {
    plate,
    firstRegistration: dateIn(valueOf(sources, 'B', DATE, 'Data[^\\d\\t]{0,60}')),
    // OCR-ul pierde des litera I de lângă dată; fără ea, data nu se atribuie nimănui.
    registeredOn: dateIn(valueOf(sources, 'I', DATE)),
    issuedOn: dateIn(valueOf(sources, '[I1lL|]\\s?[.,]?\\s?[1lI|]{1,2}', DATE)),
    brand: textIn(
      valueOf(
        sources,
        numbered('D', 1),
        `([A-Z][A-Z0-9 .\\/&-]{1,40}?)${NEXT_CODE}`,
        '(?:Marca|Marcă|MARCA)\\s*:?'
      )
    ),
    model: textIn(
      valueOf(
        sources,
        numbered('D', 3),
        `((?=[^\\t]*[A-Z])[A-Z0-9][A-Za-z0-9 .\\/+-]{0,40}?)${NEXT_CODE}`,
        '(?:Denumire[a]?\\s+comercial\\S*)\\s*:?'
      )
    ),
    vin: findVin(all) ?? undefined,
    maxMass: numberIn(
      valueOf(sources, numbered('F', 1), '(\\d{3,5})(?!\\d)', 'Mas[^\\d\\t]{0,60}'),
      100,
      60000
    ),
    serviceMass: largest(
      numberIn(valueOf(sources, 'G', '(\\d{3,5})(?!\\d)', 'Mas[^\\d\\t]{0,60}'), 100, 60000),
      numberIn(all.match(/MASA PROPRIE[^\d\n]{0,20}(\d{3,5})(?!\d)/i), 100, 60000)
    ),
    category: category?.replace(/[Il]$/, '1'),
    approval: approval?.replace(/\s/g, '').replace(/^el/i, 'e1'),
    engineCc: numberIn(
      valueOf(
        sources,
        numbered('P', 1),
        '(\\d{2,4})(?!\\d)',
        '(?:Cilindree|Capacitate)[^\\d\\t]{0,30}(?:cm\\s?[³3]\\s*\\)?)?\\s*:?'
      ),
      49,
      8400
    ),
    powerKw: numberIn(
      valueOf(sources, numbered('P', 2), '(\\d{1,4})(?![\\d])', 'Puter[^\\d\\t]{0,40}'),
      3,
      1200
    ),
    fuel: textIn(
      valueOf(
        sources,
        numbered('P', 3),
        // Rubrica Q, goală, e lipită de combustibil: „MOTORINA a".
        `([A-ZĂÂÎȘȚŞŢ][A-ZĂÂÎȘȚŞŢ+\\/ -]{2,30}?)(?:${NEXT_CODE}|(?=\\s+[a-zO0](?:\\s|$)))`,
        '(?:Combustibil|Tip[^\\t:]{0,40})\\s*:?'
      )
    ),
    color: textIn(
      valueOf(
        sources,
        'R',
        '([A-ZĂÂÎȘȚŞŢ]{3,15}(?:[ -](?:DESCHIS|[IÎ]NCHIS|METAL\\S*|PERLAT|MAT)\\b)?)(?![A-Za-z])',
        'Culoare\\S*\\s*:?'
      )
    ),
    seats: numberIn(seats, 1, 99),
    civSeries: civ
      ? `${civ[1].toUpperCase().replace('0', 'O')}${civ[2].replace(/[Il]/g, '1').replace(/O/g, '0')}`
      : undefined,
    year,
  };
  codes.firstRegistration ??= oldestDate(texts, codes.issuedOn ?? codes.registeredOn);
  // Prima înmatriculare nu poate fi după cea curentă sau după emiterea talonului.
  const later = codes.registeredOn ?? codes.issuedOn;
  if (codes.firstRegistration && later && codes.firstRegistration > later) {
    codes.firstRegistration = undefined;
  }
  return Object.fromEntries(
    Object.entries(codes).filter(([, v]) => v !== undefined)
  ) as CertificateCodes;
}

function largest(...values: (string | undefined)[]): string | undefined {
  const known = values.filter((v): v is string => !!v).map(Number);
  return known.length > 0 ? String(Math.max(...known)) : undefined;
}

/**
 * B, când OCR-ul a despărțit data de literă: până la emiterea talonului sunt tipărite exact trei date
 * (B, I și I.1), iar B e cea mai veche. Cu mai puține citite, nu se știe care lipsește.
 */
function oldestDate(texts: string[], issuedOn: string | undefined): string | undefined {
  if (!issuedOn) return undefined;
  for (const page of texts.flatMap(text => (text ?? '').split(/^-{3,}$/m))) {
    const printed = [...joinDates(page).matchAll(new RegExp(`(?<!\\d)${DATE}(?!\\d)`, 'g'))]
      .map(m => toIso(m[1], m[2], m[3]))
      .filter((iso): iso is string => !!iso && iso <= issuedOn)
      .sort();
    if (printed.length === 3) return printed[0];
  }
  return undefined;
}

/** Rubrici care, împreună, apar doar pe talon și pe CIV; pragul lasă loc pentru două citiri greșite. */
const RUBRICS: (keyof CertificateCodes)[] = [
  'brand',
  'model',
  'maxMass',
  'category',
  'approval',
  'engineCc',
  'powerKw',
  'fuel',
  'color',
  'seats',
];
const MIN_RUBRICS = 5;

/** Talon sau CIV, după rubricile tipărite. Titlul nu ajunge: apare și pe alte acte ale mașinii. */
export function certificateType(text: string): 'talon' | 'carte_auto' | null {
  const codes = readCertificateCodes(text);
  if (RUBRICS.filter(key => codes[key]).length < MIN_RUBRICS) return null;
  return /cart(?:e|ea) de identitate a vehiculului/i.test(foldDiacritics(text))
    ? 'carte_auto'
    : 'talon';
}

export function isVehicleCertificate(type: DocumentType | string): boolean {
  return type === 'talon' || type === 'carte_auto';
}

/** Ce oprește salvarea fișei: o serie de șasiu imposibilă, care ar pleca greșit și în oferta RCA. */
export function certificateProblem(
  type: DocumentType | string,
  metadata: Record<string, string>
): string | null {
  return isVehicleCertificate(type) ? vinProblem(metadata.vin) : null;
}

const FUEL_NAMES: Record<string, string> = { BENZINA: 'Benzină', MOTORINA: 'Motorină' };

function capitalized(value: string): string {
  return value.charAt(0) + value.slice(1).toLowerCase();
}

/**
 * Talonul nu are anul fabricației: cel mai apropiat e anul primei înmatriculări, ca pe asigra.ro. Un an
 * de după ea nu e al mașinii (ex. fișa veche, tipărită în PDF-ul exportat din Dosar).
 */
function yearOfConstruction(
  type: DocumentType | string,
  codes: CertificateCodes
): string | undefined {
  const registered = codes.firstRegistration?.slice(0, 4);
  if (codes.year && (!registered || codes.year <= registered)) return codes.year;
  return type === 'talon' ? registered : undefined;
}

/** Rubricile citite → cheile din `types/documentFields.ts`. */
function toFields(type: DocumentType | string, codes: CertificateCodes): Record<string, string> {
  const fuelKey = codes.fuel?.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const fields: Record<string, string | undefined> = {
    // Numărul nu apare pe CIV; ce seamănă cu unul acolo e altceva.
    plate: type === 'talon' ? codes.plate : undefined,
    marca: codes.brand,
    model: codes.model,
    vin: codes.vin,
    category: codes.category,
    an_fabricatie: yearOfConstruction(type, codes),
    data_prima_inmatriculare: codes.firstRegistration && isoToRo(codes.firstRegistration),
    combustibil: fuelKey && (FUEL_NAMES[fuelKey] ?? codes.fuel),
    cilindree_cm3: codes.engineCc,
    putere_kw: codes.powerKw,
    masa_max_kg: codes.maxMass,
    nr_locuri: codes.seats,
    culoare: codes.color && capitalized(codes.color),
    serie_civ: codes.civSeries,
    omologare: type === 'carte_auto' ? codes.approval : undefined,
  };
  return Object.fromEntries(Object.entries(fields).filter((e): e is [string, string] => !!e[1]));
}

export function certificateFields(
  type: DocumentType | string,
  ...texts: string[]
): Record<string, string> {
  const codes = readCertificateCodes(...texts);
  if (type === 'carte_auto') codes.civSeries ??= loneCivSeries(texts);
  return toFields(type, codes);
}

/** Pe CIV, seria e tipărită singură, lângă codul de bare, fără nicio etichetă („K 123456"). */
function loneCivSeries(texts: string[]): string | undefined {
  const found = texts
    .flatMap(text => cleanLines(text ?? ''))
    .map(line => line.match(/^([A-Z])\s?(\d{6})$/))
    .filter(m => m !== null)
    .map(m => `${m[1]}${m[2]}`);
  return new Set(found).size === 1 ? found[0] : undefined;
}

/** Masa maximă nu poate fi masa în serviciu și nici mai mică decât ea: e rubrica G luată drept F.1. */
function isServiceMass(value: string | undefined, codes: CertificateCodes): boolean {
  const mass = Number(value?.replace(/\D/g, ''));
  return !!value && !!codes.serviceMass && mass <= Number(codes.serviceMass);
}

/** AAAA-LL-ZZ sau ZZ.LL.AAAA → ZZ.LL.AAAA, ori undefined dacă nu e o dată reală. */
function roDate(value: string): string | undefined {
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const ro = value.match(new RegExp(`^${DATE}$`));
  const real = iso ? toIso(iso[3], iso[2], iso[1]) : ro ? toIso(ro[1], ro[2], ro[3]) : undefined;
  return real && isoToRo(real);
}

const CIV_SERIES = /^[A-Z]\d{6,7}$/;

/**
 * Câmpurile întoarse de AI, corectate cu rubricile citite din textul documentului: codul tipărit bate
 * interpretarea, iar o valoare care e sigur a altei rubrici se aruncă (rămâne de completat).
 */
export function reconcileCertificateFields(
  type: DocumentType | string,
  codes: CertificateCodes,
  aiFields: Record<string, string>
): Record<string, string> {
  const ai = { ...aiFields };
  // Anul fabricației nu e tipărit pe talon: ce întoarce AI-ul e ghicit (sau copiat din exemplu).
  if (type === 'talon') delete ai.an_fabricatie;
  if (isServiceMass(ai.masa_max_kg, codes)) delete ai.masa_max_kg;
  if (ai.vin) ai.vin = repairVin(ai.vin);
  if (ai.serie_civ) {
    ai.serie_civ = ai.serie_civ.toUpperCase().replace(/\s/g, '');
    if (!CIV_SERIES.test(ai.serie_civ)) delete ai.serie_civ;
  }
  if (ai.data_prima_inmatriculare) {
    const date = roDate(ai.data_prima_inmatriculare);
    const other = [codes.registeredOn, codes.issuedOn].some(d => d && isoToRo(d) === date);
    if (date && !other) ai.data_prima_inmatriculare = date;
    else delete ai.data_prima_inmatriculare;
  }
  const read = toFields(type, codes);
  const year = type === 'talon' && ai.data_prima_inmatriculare?.slice(-4);
  return { ...ai, ...(year ? { an_fabricatie: year } : {}), ...read };
}

/**
 * Valorile din fișă care nu pot fi adevărate, după ce e tipărit pe act: o serie de șasiu cu I, O sau Q,
 * masa proprie trecută drept masă maximă, un an de fabricație de după prima înmatriculare.
 */
export function impossibleFields(
  type: DocumentType | string,
  stored: Record<string, string> | undefined,
  ocrText: string | undefined
): string[] {
  if (!isVehicleCertificate(type) || !stored) return [];
  const codes = readCertificateCodes(ocrText ?? '');
  const registered = codes.firstRegistration?.slice(0, 4);
  const year = stored.an_fabricatie?.trim();
  return [
    ...(codes.vin && vinProblem(stored.vin) ? ['vin'] : []),
    ...(codes.maxMass &&
    stored.masa_max_kg !== codes.maxMass &&
    isServiceMass(stored.masa_max_kg, codes)
      ? ['masa_max_kg']
      : []),
    ...(year && registered && year > registered ? ['an_fabricatie'] : []),
  ];
}

/**
 * Un document deja salvat: rămâne ce e în fișă (poate corectat de om), iar golurile se completează din
 * textul citit atunci. Se înlocuiesc doar valorile imposibile.
 */
export function completeCertificateFields(
  type: DocumentType | string,
  stored: Record<string, string> | undefined,
  ocrText: string | undefined
): Record<string, string> {
  if (!isVehicleCertificate(type) || !ocrText) return stored ?? {};
  const wrong = impossibleFields(type, stored, ocrText);
  const kept = Object.fromEntries(
    Object.entries(stored ?? {}).filter(([key, v]) => v?.trim() && !wrong.includes(key))
  );
  return { ...certificateFields(type, ocrText), ...kept };
}
