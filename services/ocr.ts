import TextRecognition from '@react-native-ml-kit/text-recognition';
import type { TextBlock } from '@react-native-ml-kit/text-recognition';
import type { DocumentType } from '@/types';
import { isLocalFuelPrice, reconcileFuelAmounts } from './ocr/fuelAmounts';
import { amountAfter, amountBeforeCurrency, normalizeAmount } from './ocr/money';

export type { TextBlock };

export interface OcrResult {
  text: string; // tot textul extras
  blocks: string[]; // blocuri separate de text
  rawBlocks: TextBlock[]; // blocuri brute cu bounding boxes și metadate
}

/**
 * Extrage text dintr-o imagine locală.
 * @param imageUri - URI local (file:// sau path direct)
 */
export async function extractText(imageUri: string): Promise<OcrResult> {
  const result = await TextRecognition.recognize(imageUri);
  const blocks = result.blocks.map(b => b.text).filter(t => t.trim().length > 0);
  return {
    text: result.text,
    blocks,
    rawBlocks: result.blocks,
  };
}

/**
 * Extrage ultimele 4 cifre și data de expirare dintr-un text (pentru carduri).
 * Returnează { last4, expiry } sau null dacă nu găsește.
 */
export function extractCardInfo(text: string): { last4?: string; expiry?: string } {
  const result: { last4?: string; expiry?: string } = {};

  // Ultimele 4 cifre (pattern: 4 cifre consecutive, de obicei la final de grup)
  const cardPattern = /\b(\d{4})\s*$/m;
  const cardMatch = text.match(cardPattern);
  if (cardMatch) result.last4 = cardMatch[1];

  // Data expirare format MM/YY sau MM/YYYY
  const expiryPattern = /\b(0[1-9]|1[0-2])\s*[\/\-]\s*(\d{2,4})\b/;
  const expiryMatch = text.match(expiryPattern);
  if (expiryMatch) result.expiry = `${expiryMatch[1]}/${expiryMatch[2].slice(-2)}`;

  return result;
}

export interface FuelInfo {
  liters?: number;
  km?: number;
  price?: number;
  priceL?: number; // RON/litru (din "PRICE_PER_L X CANTITY L" pe bonurile MOL/OMV/Petrom)
  date?: string; // AAAA-LL-ZZ dacă găsit
  station?: string; // brand + adresă (ex. "OMV Cluj-Napoca, Calea Turzii")
  pump?: number; // nr. pompă (din prefixul "*N PRODUS" pe bonurile MOL/OMV/Petrom)
}

// Branduri benzinărie cunoscute pe piața RO. Ordine: cei mai frecvenți primii.
const STATION_BRANDS = [
  'OMV',
  'MOL',
  'Petrom',
  'Lukoil',
  'Rompetrol',
  'Socar',
  'Gazprom',
  'Shell',
  'BP',
  'Avia',
  'Eko',
];
const BRAND_REGEX = new RegExp(`\\b(${STATION_BRANDS.join('|')})\\b`, 'i');

// Filtrăm liniile care evident NU sunt adresa (sume, total, CUI, cantitate, TVA, etc.)
const NOISE_REGEX =
  /^\s*(total|tva|tax|cnp|cui|cif|reg\.?\s*com|cantitate|pret|preț|sum[aă]|nr\.?\s*bon|cas[aă]|operator|client|nr\.?\s*chitan|data|ora|pl[aă]ti)/i;

/**
 * Extrage informația despre benzinărie din textul OCR al unui bon.
 * Strategia: găsește primul brand cunoscut, apoi adaugă linia următoare dacă pare o adresă.
 */
export function extractStation(text: string): string | undefined {
  const lines = text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    if (BRAND_REGEX.test(lines[i])) {
      const brandLine = lines[i].replace(/\s+/g, ' ').trim();
      // Caută linia următoare care arată ca o adresă (nu e zgomot și are litere)
      let address = '';
      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        const candidate = lines[j].replace(/\s+/g, ' ').trim();
        if (NOISE_REGEX.test(candidate)) continue;
        if (!/[a-zA-ZăâîșțĂÂÎȘȚ]{3,}/.test(candidate)) continue;
        // Sărim peste linii care încep cu cifre lungi (probabil cod fiscal / numere bon)
        if (/^\d{5,}/.test(candidate)) continue;
        address = candidate;
        break;
      }
      return address ? `${brandLine}, ${address}` : brandLine;
    }
  }
  return undefined;
}

/**
 * Extrage informații dintr-o factură utilități (OCR text).
 * Detectează codul loc de consum (POD/CLC), codul client și telefonul call-center.
 */
export function extractUtilityInvoiceInfo(text: string): {
  customerCode?: string;
  consumptionPointCode?: string;
  supportPhone?: string;
} {
  const result: {
    customerCode?: string;
    consumptionPointCode?: string;
    supportPhone?: string;
  } = {};

  // POD curent / CLC gaz: "RO" urmat de cifre/litere (min 8 caractere după RO).
  const pod = text.match(/\bRO[0-9A-Z]{8,}\b/);
  if (pod) result.consumptionPointCode = pod[0];

  // Cod client / cod de încasare: după etichetă, secvență de 6-12 cifre.
  const cc = text.match(/cod\s+(?:client|de\s+[îi]ncasare)\D{0,10}(\d{6,12})/i);
  if (cc) result.customerCode = cc[1];

  // Telefon call-center: 0800/0801/021/03xx/07xx, grupuri de cifre cu spații/puncte.
  const phone = text.match(/\b0(?:800|801|21|3\d{2}|7\d{2})[\d.\s]{5,}\d\b/);
  if (phone) result.supportPhone = phone[0].replace(/[.\s]/g, '');

  return result;
}

/** Linia „preț × cantitate”, în ordinea în care e tipărită; fără „L”, doar dacă produsul dă totalul. */
function readFuelSale(
  text: string,
  total: number | undefined
): { liters: number; priceL: number } | undefined {
  const priceFirst = text.match(/(\d+\.\d+)\s*[X×*]\s*(\d+(?:\.\d+)?)\s*L(?:itri)?\b/i);
  const litersFirst = text.match(/(\d+(?:\.\d+)?)\s*L(?:itri)?\s*[X×*]\s*(\d+\.\d+)/i);
  if (priceFirst) return { priceL: Number(priceFirst[1]), liters: Number(priceFirst[2]) };
  if (litersFirst) return { priceL: Number(litersFirst[2]), liters: Number(litersFirst[1]) };
  if (!total) return undefined;
  for (const m of text.matchAll(/(\d+\.\d+)\s*[X×*]\s*(\d+\.\d+)/gi)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (Math.abs(a * b - total) > total * 0.01) continue;
    // Casele de marcat tipăresc cantitatea întâi; invers doar când al doilea nu poate fi un preț.
    return isLocalFuelPrice(b) || !isLocalFuelPrice(a)
      ? { liters: a, priceL: b }
      : { liters: b, priceL: a };
  }
  return undefined;
}

/**
 * Extrage informații dintr-un bon de motorină (OCR text).
 * Detectează litri, km total (odometru), prețul total și data.
 */
export function extractFuelInfo(text: string): FuelInfo {
  const result: FuelInfo = {};
  // Virgulă → punct; „45, 230 L” (spațiu pus de OCR după virgulă) e un singur număr.
  const normalized = text
    .replace(/(\d), (?=\d{2,3}\s*(?:L\b|litri|X))/gi, '$1.')
    .replace(/,/g, '.');

  // Preț total: "Total: 250.50", "Suma: 250.50 lei", "250.50 RON".
  // Word boundary pe Total + lookahead negativ ca SUBTOTAL și TOTAL TVA să nu
  // câștige înaintea liniei TOTAL pure. Calculat ÎNAINTEA litrilor — folosit
  // de cross-check-ul matematic pentru cantitate.
  // Întâi formatul cu mii („1.234,56”), pe textul brut; apoi cel simplu, unde „7.249 lei/L”
  // e un preț cu trei zecimale, nu o mie.
  const priceLabels = [
    /\bTotal\s*:\s*/,
    /\bTotal(?!\s+TVA)\s*(?:de\s+plat[aă]\s*)?(?:(?:lei|ron)\b\s*)?:?\s*/,
    /Suma\s*:?\s*/,
  ];
  const thousands = String.raw`(\d{1,3}(?:[ .,]\d{3})+[.,]\d{2})(?!\d)`;
  for (const label of priceLabels) {
    const grouped = text.match(new RegExp(label.source + thousands, 'i'));
    const plain = normalized.match(new RegExp(label.source + String.raw`(\d+\.?\d*)`, 'i'));
    if (grouped) result.price = parseFloat(normalizeAmount(grouped[1]));
    else if (plain) result.price = parseFloat(plain[1]);
    if (result.price !== undefined) break;
  }
  if (result.price === undefined) {
    const price =
      amountBeforeCurrency(text, 'RON\\b|lei\\b') ??
      normalized.match(/(\d+\.?\d*)\s*(?:RON|lei)\b/i)?.[1];
    if (price) result.price = parseFloat(price);
  }

  // Litri — strategia ierarhică:
  // 1. „PREȚ X CANTITATE L” (MOL/OMV/Petrom) sau „CANTITATE L X PREȚ” (celelalte case de marcat),
  //    cu verificare: dacă total / preț diferă de cantitate, OCR-ul a confundat o cifră (1↔8, 0↔6).
  // 2. Fallback: pattern-uri "NN.NN L", "Cantitate:", "Quantity:" (case-insensitive
  //    obligatoriu — bonurile RO sunt de regulă ALL CAPS).
  const sale = readFuelSale(normalized, result.price);
  if (sale) {
    result.priceL = sale.priceL;
    const read = reconcileFuelAmounts({ ...sale, price: result.price });
    result.price = read.price;
    const { liters } = read;
    if (liters && isLocalFuelPrice(sale.priceL)) {
      const computed = result.price && Math.round((result.price / sale.priceL) * 100) / 100;
      result.liters = computed && Math.abs(liters - computed) > 0.5 ? computed : liters;
    }
  }
  if (result.liters === undefined) {
    const litersPatterns = [
      /(\d+\.?\d*)\s*L(?:itri?)?(?:\b|$)/i,
      /Cantitate\s*:?\s*(\d+\.?\d*)/i,
      /Quantity\s*:?\s*(\d+\.?\d*)/i,
    ];
    for (const p of litersPatterns) {
      const m = normalized.match(p);
      if (m) {
        result.liters = parseFloat(m[1]);
        break;
      }
    }
  }

  Object.assign(result, reconcileFuelAmounts(result));

  // KM odometru: doar cu cuvânt-cheie explicit (Odometru/Rulaj/Kilometraj).
  // NU folosim pattern bare "KM 12345" — ar prinde fals "AUTOSTRADA A1 KM 316360"
  // (poziția stației pe drum) drept odometru.
  const kmPatterns = [
    /Odometru\s*:?\s*(\d{5,6})/i,
    /Rulaj\s*:?\s*(\d{5,6})/i,
    /Kilometraj\s*:?\s*(\d{5,6})/i,
  ];
  for (const p of kmPatterns) {
    const m = normalized.match(p);
    if (m) {
      result.km = parseInt(m[1], 10);
      break;
    }
  }

  // Nr. pompă: prefixul "*N PRODUS" la începutul liniei produsului (MOL/OMV/Petrom).
  // Ex: "*2 MOTORINA EVO D", "*1 BENZINA 95", "*12 GPL".
  const pumpMatch = normalized.match(/\*\s*(\d{1,2})\s+(MOTORIN|BENZIN|GPL|GAZ|DIESEL)/i);
  if (pumpMatch) {
    const n = parseInt(pumpMatch[1], 10);
    if (n >= 1 && n <= 20) result.pump = n;
  }

  // Data: DD.MM.YYYY sau DD/MM/YYYY → convertit la AAAA-LL-ZZ
  const datePattern = /(\d{2})[.\/](\d{2})[.\/](\d{4})/;
  const dateMatch = text.match(datePattern);
  if (dateMatch) {
    result.date = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
  }

  // Benzinărie: brand cunoscut + linia adresă următoare
  const station = extractStation(text);
  if (station) result.station = station;

  return result;
}

export interface InvoiceInfo {
  invoice_number?: string;
  supplier?: string;
  amount?: string;
  due_date?: string;
}

export function extractInvoiceInfo(text: string): InvoiceInfo {
  const result: InvoiceInfo = {};

  // Nr. factură: "Nr." sau "Factura nr." sau "Invoice"
  const invoiceMatch = text.match(
    /(?:factur[aă]\s*nr\.?\s*|nr\.?\s*factur[aă]\s*|invoice\s*(?:no\.?|nr\.?)\s*)([A-Z0-9\-\/]+)/i
  );
  if (invoiceMatch) result.invoice_number = invoiceMatch[1].trim();

  // Sumă total
  const amount =
    amountAfter(text, ['\\btotal\\s*(?:de\\s*plat[aă])?', 'suma']) ??
    amountBeforeCurrency(text, 'RON|lei');
  if (amount) result.amount = amount;

  // Scadentă: "Scadentă la", "Data scadenței"
  const dueDatePatterns = [/scaden[tț][aă]\s*(?:la\s*)?(\d{2}[.\/-]\d{2}[.\/-]\d{4})/i];
  for (const p of dueDatePatterns) {
    const m = text.match(p);
    if (m) {
      const parts = m[1].match(/(\d{2})[.\/-](\d{2})[.\/-](\d{4})/);
      if (parts) result.due_date = `${parts[3]}-${parts[2]}-${parts[1]}`;
      break;
    }
  }

  return result;
}

export function extractPlateNumber(text: string): string | undefined {
  // Format RO: BB-12-ABC, B-123-ABC, B 123 ABC
  const plateMatch = text.match(/\b([A-Z]{1,2})\s*[-]?\s*(\d{2,3})\s*[-]?\s*([A-Z]{1,3})\b/);
  if (plateMatch) return `${plateMatch[1]}-${plateMatch[2]}-${plateMatch[3]}`;
  return undefined;
}

export interface DocumentInfo {
  cnp?: string; // 13 cifre
  birth_date?: string; // format AAAA-LL-ZZ (derivat din CNP)
  expiry_date?: string; // format AAAA-LL-ZZ
  issue_date?: string; // format AAAA-LL-ZZ
  series?: string; // seria documentului (ex. "RR 123456", "RT123456")
  name?: string; // NUME + PRENUME concatenate
  address?: string; // adresa de domiciliu (dacă apare în document)
  rawText?: string; // textul brut pentru debugging
}

/**
 * Derivă data nașterii dintr-un CNP românesc.
 * CNP format: S AA LL ZZ JJ NNN C
 *   S: 1/2 → 1900-1999, 3/4 → 1800-1899, 5/6 → 2000-2099, 7/8 → 1900-1999 (rezidenți)
 */
export function extractDobFromCnp(cnp: string): string | undefined {
  if (!/^\d{13}$/.test(cnp)) return undefined;
  const s = parseInt(cnp[0], 10);
  const aa = parseInt(cnp.slice(1, 3), 10);
  const ll = cnp.slice(3, 5);
  const zz = cnp.slice(5, 7);
  let year: number;
  if (s === 1 || s === 2) year = 1900 + aa;
  else if (s === 3 || s === 4) year = 1800 + aa;
  else if (s === 5 || s === 6) year = 2000 + aa;
  else if (s === 7 || s === 8) year = 1900 + aa;
  else return undefined;
  const month = parseInt(ll, 10);
  const day = parseInt(zz, 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  return `${year}-${ll}-${zz}`;
}

interface MrzData {
  dob?: string; // AAAA-LL-ZZ
  expiry?: string; // AAAA-LL-ZZ
  documentNumber?: string;
}

function parseMrz(text: string): MrzData {
  const result: MrzData = {};

  // Convertire YYMMDD → AAAA-LL-ZZ
  function mrzDateToIso(yymmdd: string): string {
    const yy = parseInt(yymmdd.slice(0, 2), 10);
    const mm = yymmdd.slice(2, 4);
    const dd = yymmdd.slice(4, 6);
    // Heuristică: dacă yy > 50 → 1900s, altfel 2000s
    // (buletine emise acum au expiry max 2031–2035, deci yy=31..35 → 2000s)
    const year = yy > 50 ? 1900 + yy : 2000 + yy;
    return `${year}-${mm}-${dd}`;
  }

  // MRZ: linii de 20+ caractere conținând doar litere mari, cifre și '<'
  const mrzLines = text
    .split('\n')
    .map(l => l.replace(/\s/g, ''))
    .filter(l => /^[A-Z0-9<]{20,}$/.test(l));

  for (const line of mrzLines) {
    // Pattern MRZ linia 2: YYMMDD urmat de cifră check, gen M/F/<, YYMMDD urmat de cifră check
    const mrzMatch = line.match(/(\d{6})[0-9M]([MF<])(\d{6})[0-9]/);
    if (mrzMatch) {
      result.dob = mrzDateToIso(mrzMatch[1]);
      result.expiry = mrzDateToIso(mrzMatch[3]);
      break;
    }

    // Fallback: 2+ secvențe de 6 cifre în linie MRZ → probabil DOB și expiry
    const dateMatches = [...line.matchAll(/(\d{6})/g)];
    if (dateMatches.length >= 2) {
      for (const m of dateMatches) {
        const mm = parseInt(m[1].slice(2, 4), 10);
        if (mm >= 1 && mm <= 12) {
          if (!result.dob) {
            result.dob = mrzDateToIso(m[1]);
          } else if (!result.expiry) {
            result.expiry = mrzDateToIso(m[1]);
            break;
          }
        }
      }
      if (result.dob && result.expiry) break;
    }
  }

  return result;
}

/**
 * Extrage informații din text OCR al unui document românesc (buletin, pașaport, etc.)
 */
export function extractDocumentInfo(text: string): DocumentInfo {
  const result: DocumentInfo = { rawText: text };
  const lines = text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  // Parsare MRZ — sursă de adevăr pentru DOB și expiry pe buletin
  const mrz = parseMrz(text);
  // Pre-populăm expiry din MRZ dacă disponibil
  if (mrz.expiry) result.expiry_date = mrz.expiry;

  // CNP: exact 13 cifre consecutive
  const cnpMatch = text.match(/\b([1-9]\d{12})\b/);
  if (cnpMatch) {
    result.cnp = cnpMatch[1];
    result.birth_date = extractDobFromCnp(cnpMatch[1]);
  }

  // Adresă domiciliu (prezentă pe unele CI-uri): caută după keyword "Domiciliu" sau "Adresă"
  // sau linii care conțin "Str.", "B-dul", "Calea", "Bd.", "Aleea" + număr
  const addrByKeyword = text.match(/(?:domiciliu|adres[aă])\s*:?\s*\n?\s*(.{10,120})/i);
  if (addrByKeyword) {
    result.address = addrByKeyword[1].trim().replace(/\s+/g, ' ');
  } else {
    const addrInline = text.match(
      /\b(?:str\.|strada|b-dul|bulevardul?|calea|aleea|bd\.)\s+[A-ZĂÂÎȘȚ][^\n]{5,80}/i
    );
    if (addrInline) {
      result.address = addrInline[0].trim().replace(/\s+/g, ' ');
    }
  }

  // Date format: DD.MM.YYYY sau DD/MM/YYYY → conversie la AAAA-LL-ZZ
  function parseDate(s: string): string | undefined {
    const m = s.match(/(\d{2})[.\/\-](\d{2})[.\/\-](\d{4})/);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    return undefined;
  }

  // Data expirare: "Valabilă până la", "Valabil până la", "Valid until", "Expiry", "EXPIRY DATE"
  // (keywords au prioritate față de MRZ — mai precis pe alte doc-uri)
  const expiryKeywords = /valabil[ăa]\s+p[âa]n[ăa]\s+la|valid\s+until|expiry\s+date?|exp[.:]/i;
  for (let i = 0; i < lines.length; i++) {
    if (expiryKeywords.test(lines[i])) {
      const dateOnSame = parseDate(lines[i]);
      if (dateOnSame) {
        result.expiry_date = dateOnSame;
        break;
      }
      if (i + 1 < lines.length) {
        const dateNext = parseDate(lines[i + 1]);
        if (dateNext) {
          result.expiry_date = dateNext;
          break;
        }
      }
    }
  }
  // Fallback: dacă nu s-a găsit expiry prin keywords și nici MRZ, ia ULTIMA dată din document
  if (!result.expiry_date) {
    const allDates = [...text.matchAll(/(\d{2})[.\/\-](\d{2})[.\/\-](\d{4})/g)];
    if (allDates.length > 0) {
      const last = allDates[allDates.length - 1];
      result.expiry_date = `${last[3]}-${last[2]}-${last[1]}`;
    }
  }

  // Data emitere: "Eliberat la", "Data emiterii", "Date of issue".
  // Documente medicale (buletine analize, scrisori): data documentului este
  // „Data recoltării" / „Data rezultatului" / „Data înregistrării" — NU data
  // nașterii (care, pe analize, apare explicit și e și derivată din CNP).
  const issueKeywords =
    /eliberat\s+la|data\s+emiterii?|date\s+of\s+issue|data\s+recolt[ăa]rii|data\s+rezultat|data\s+[îi]nregistr[ăa]rii/i;
  for (let i = 0; i < lines.length; i++) {
    if (issueKeywords.test(lines[i])) {
      const dateOnSame = parseDate(lines[i]);
      if (dateOnSame) {
        result.issue_date = dateOnSame;
        break;
      }
      if (i + 1 < lines.length) {
        const dateNext = parseDate(lines[i + 1]);
        if (dateNext) {
          result.issue_date = dateNext;
          break;
        }
      }
    }
  }
  // Fallback îmbunătățit: dacă avem 3 date (DOB, emitere, expirare),
  // excludem expiry și DOB din MRZ și luăm cea mai recentă dată rămasă
  if (!result.issue_date) {
    const allDates = [...text.matchAll(/(\d{2})[.\/\-](\d{2})[.\/\-](\d{4})/g)];
    const parsedDates = allDates.map(m => `${m[3]}-${m[2]}-${m[1]}`);
    const uniqueDates = [...new Set(parsedDates)].sort();
    // Exclude expiry, DOB din MRZ și data nașterii derivată din CNP.
    // Data nașterii NU poate fi niciodată data emiterii — fără excluderea ei,
    // un buletin de analize (fără MRZ, cu o singură altă dată consumată ca
    // expiry) cădea pe data nașterii ca issue_date.
    const candidates = uniqueDates.filter(
      d => d !== result.expiry_date && d !== mrz.dob && d !== result.birth_date
    );
    if (candidates.length > 0) {
      // Ia cea mai recentă dată dintre candidați (probabil data emiterii)
      result.issue_date = candidates[candidates.length - 1];
    } else if (uniqueDates.length >= 2) {
      // Fallback final: penultima dată (diferită de expiry și de data nașterii)
      const nonExpiry = uniqueDates.filter(
        d => d !== result.expiry_date && d !== result.birth_date
      );
      if (nonExpiry.length > 0) result.issue_date = nonExpiry[nonExpiry.length - 1];
    }
  }

  // Seria documentului: "RR 123456", "XB123456", "IF 123456" etc.
  // Pattern: 2 litere mari + spațiu opțional + 6 cifre
  const seriesMatch = text.match(/\b([A-Z]{2})\s*(\d{6})\b/);
  if (seriesMatch) result.series = `${seriesMatch[1]} ${seriesMatch[2]}`;

  // Nume: caută linii cu text ALL CAPS de minim 3 caractere, ignorând cuvinte comune
  const ignoredWords = new Set([
    'ROMANIA',
    'ROMÂNÂ',
    'CARTE',
    'IDENTITATE',
    'BULETIN',
    'CNP',
    'SERIA',
    'NR',
    'SEX',
    'MF',
    'M',
    'F',
  ]);
  const capsLines = lines.filter(l => {
    const words = l.split(/\s+/);
    return (
      words.length >= 1 &&
      words.every(w => /^[A-ZĂÂÎȘȚ\-]+$/.test(w)) &&
      l.length >= 4 &&
      !ignoredWords.has(l.toUpperCase().trim()) &&
      !/^\d+$/.test(l)
    );
  });
  // Primele 1-2 linii ALL CAPS care nu sunt CNP/serie sunt probabil Nume + Prenume
  const nameLines = capsLines.filter(l => !/\d/.test(l)).slice(0, 2);
  if (nameLines.length > 0) result.name = nameLines.join(' ');

  return result;
}

/**
 * Detectează tipul documentului din textul OCR.
 * Returnează tipul detectat sau null dacă nu e sigur.
 */
export function detectDocumentType(text: string): DocumentType | null {
  const t = text.toLowerCase();

  // ── Medical documents (verificate ÎNTÂI — titlul medical are prioritate
  //    asupra cuvintelor administrative gen „contract" care apar pe scrisori
  //    medicale CNAS ca număr de contract servicii) ──────────────────────────
  if (/scrisoare medical[aă]/.test(t)) return 'scrisoare_medicala';
  if (/bilet de externare|bilet externare|epicriz[aă]/.test(t)) return 'bilet_externare';
  if (/bilet de trimitere|bilet trimitere/.test(t)) return 'bilet_trimitere';
  if (/fi[sș][aă] de consulta[tț]ie|fi[sș][aă] consulta[tț]ie/.test(t)) return 'fisa_consultatie';
  if (/re[tț]et[aă] medical[aă]|prescrip[tț]ie medical[aă]|rp\/?\s*medicament/.test(t))
    return 'reteta_medicala';
  // Imagistică: investigația + secțiunea „Concluzie” / „Descriere” sau medicul radiolog.
  // Indicatorii sunt cumulativi, iar acronimele se caută ca întregi cuvinte: `ct` fără
  // limite se găsește în „factură”, „contract”, „defect”, iar „descriere” e o coloană
  // obișnuită pe facturi. „CT” singur (și prescurtarea pentru „cont”) cere context medical.
  const isInvoice = /factur[aă]|invoice/.test(t) && /\btva\b|total|scaden[tț]/.test(t);
  const isImaging =
    /\brmn\b|computer tomograf|tomografi|ecografi|radiografi|mamografi|scintigrafi/.test(t) ||
    (/\bct\b/.test(t) && /radiolog|imagistic|\bexam|pacient|\bnativ|contrast/.test(t));
  if (isImaging && !isInvoice && /concluzi|descriere|radiolog|imagistic/.test(t)) {
    return 'imagistica';
  }
  // Analize: indicatori clari + valori cu unități + referință („Interval biologic de
  // referință” pe buletinele acreditate).
  if (
    /hemoleucogram[aă]|biochimie|hemoglobin[aă]|glicemie|lipidogram[aă]|\btsh\b|\bf?t[34]\b|colesterol|transaminaze|\buree|creatinin[aă]/.test(
      t
    ) &&
    /valori? (?:biologic[aeă] )?de referin[tț][aă]|interval(?:e|ul)? (?:biologic[eă]? )?(?:de )?referin[tț][aă]|limit[aă] (?:laboratorului|normal[aă])/.test(
      t
    )
  ) {
    return 'analize_medicale';
  }
  // Vaccin uman: separat de vaccin_animal. „Vaccin"/„Vaccinare" + nume vaccin
  // uman + cabinet, NU cuvinte veterinare.
  if (
    /(vaccin|vaccinare|certificat (de )?vaccinare)/.test(t) &&
    !/veterinar|clinic[aă] veterinar[aă]|cabinet veterinar|\bvet\b/.test(t) &&
    /\b(?:bcg|dtpa|ror|hpv|grip[aă]|covid|hepatit[aă] [ab]|td|tdap|polio|pneumococ)/.test(t)
  ) {
    return 'vaccin_persoana';
  }

  // ── Vehicul ───────────────────────────────────────────────────────────────
  if (/asigurare.*obligatorie|r\.c\.a\.|asigurare rca|\brca\b/.test(t)) return 'rca';
  if (/\bcasco\b/.test(t)) return 'casco';
  if (/inspec[tț]ie tehnic[aă]|inspec[tț]ie periodic[aă]|\bitp\b/.test(t)) return 'itp';
  if (/vignet[aă]|rovinieta/.test(t)) return 'vigneta';
  if (/carte de identitate a vehiculului|\bciv\b/.test(t)) return 'carte_auto';
  // Talonul real scrie „CERTIFICATUL DE ÎNMATRICULARE" (cu articol) — `certificatul
  // de` NU se potrivea pe `certificat de` lipit. Acceptăm și forma articulată, plus
  // varianta cu diacritice pierdute la OCR (î→i). Fără vision (model local), asta e
  // singura cale prin care talonul se detectează offline.
  if (/\btalon\b|certificat(?:ul)? de [îi]nmatriculare/.test(t)) return 'talon';

  // ── Persoană (acte identitate) ────────────────────────────────────────────
  if (/carte de identitate|buletin de identitate|c\.i\.|identity card/.test(t)) return 'buletin';
  if (/pa[sş]aport|passport/.test(t)) return 'pasaport';
  if (/permis de conducere|driving licen[sc]e/.test(t)) return 'permis_auto';

  // ── Proprietate ───────────────────────────────────────────────────────────
  if (/act de proprietate|contract de v[âa]nzare[\-\s]cump[aă]rare/.test(t))
    return 'act_proprietate';
  if (/num[aă]r cadastral|extras de carte funciar[aă]/.test(t)) return 'cadastru';
  if (/asigurare.*dezastre|politi[aă] pad|\bpad\b/.test(t)) return 'pad';
  if (/impozit.*proprietate|tax.*property/.test(t)) return 'impozit_proprietate';

  // ── Facturi/bonuri ────────────────────────────────────────────────────────
  if (/factur[aă]|invoice/.test(t)) return 'factura';
  if (/bon fiscal|chitant[aă]|receipt/.test(t)) return 'bon_cumparaturi';

  // ── Contract (STRICT — necesită titlu central + indicator de tip contract,
  //    NU doar mențiunea cuvântului „contract" undeva în text. Asta evită
  //    fals pozitive pe documente medicale CNAS care au „Contract/convenție
  //    Nr X" ca referință administrativă) ─────────────────────────────────────
  if (
    /(^|\n)\s*contract\s+(de\s+)?(prest[aă]ri serv|[îi]nchiriere|chirie|v[âa]nzare|cump[aă]rare|servicii|munc[aă]|colaborare|comodat|mandat|consign[aă])/.test(
      t
    )
  )
    return 'contract';

  if (/garantie|garan[tț]ie|warranty|certificat de garan[tț]ie/.test(t)) return 'garantie';
  if (/bilet|ticket|boarding pass/.test(t)) return 'bilet';
  if (/abonament|subscri/.test(t)) return 'abonament';
  if (/stingator|extinctor/.test(t)) return 'stingator_incendiu';

  // ── Veterinar (DUPĂ medical uman, ca să nu prindă scrisorile medicale) ───
  if (/veterinar|clinic[aă] veterinar[aă]|cabinet veterinar|\bvet\b/.test(t)) {
    if (/vaccin|vaccinare/.test(t)) return 'vaccin_animal';
    if (/deparazitare|antiparazitar/.test(t)) return 'deparazitare';
    return 'vizita_vet';
  }
  // Fallback dacă cuvintele veterinare lipsesc dar apar termeni specifici
  if (/deparazitare|antiparazitar/.test(t)) return 'deparazitare';

  return null;
}

/**
 * Formatează toate informațiile extrase din OCR ca text pentru câmpul descriere/notă.
 */
export function formatOcrSummary(text: string, info: DocumentInfo): string {
  const parts: string[] = [];
  if (info.name) parts.push(`Nume: ${info.name}`);
  if (info.cnp) parts.push(`CNP: ${info.cnp}`);
  if (info.birth_date) {
    const [y, m, d] = info.birth_date.split('-');
    parts.push(`Data nașterii: ${d}.${m}.${y}`);
  }
  if (info.series) parts.push(`Seria: ${info.series}`);
  if (info.issue_date) parts.push(`Emis: ${info.issue_date}`);
  if (info.expiry_date) parts.push(`Expiră: ${info.expiry_date}`);
  if (info.address) parts.push(`Adresă: ${info.address}`);
  // Fallback: dacă nu avem date structurate, pune text brut filtrat (fără linii MRZ)
  if (parts.length === 0 && text.trim()) {
    const clean = text
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 2 && !/^[A-Z0-9<]{10,}$/.test(l.replace(/\s/g, '')))
      .join(' ')
      .trim()
      .slice(0, 300);
    if (clean) parts.push(clean);
  }
  return parts.join('\n');
}
