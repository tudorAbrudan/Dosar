import * as Crypto from 'expo-crypto';
import { sendAiRequest, sendAiRequestWithImage } from './aiProvider';
import type { VisionTier } from './aiProvider';
import type { ExtractResult } from './ocrExtractors';
import type { DocumentType } from '@/types';
import { DOCUMENT_TYPE_LABELS, NO_EXPIRY_DOC_TYPES } from '@/types';
import { reconcileWithText } from './ocr/reconcile';

const MAX_OCR_CHARS = 3000;

/**
 * De la câte caractere considerăm transcrierea on-device (Vision / ML Kit)
 * suficientă cât să NU mai cerem AI-ului secțiunea ===OCR===.
 *
 * Re-transcrierea e cea mai scumpă parte a apelului: până la 3500 tokeni de
 * OUTPUT (de ~3x prețul input-ului) pentru un text pe care îl avem deja gratis
 * de pe device. Peste prag trimitem textul ca referință + imaginea pentru
 * dezambiguizare vizuală și cerem doar ===META=== (~600 tokeni output).
 */
const MIN_OCR_CHARS_FOR_META_ONLY = 200;

/** Tipuri cu scris de mână / ștampile — merită modelul vision „greu". */
const HIGH_VISION_TIER_TYPES: DocumentType[] = ['talon', 'itp'];

function visionTierForType(type: DocumentType): VisionTier {
  return HIGH_VISION_TIER_TYPES.includes(type) ? 'high' : 'light';
}

interface TypeConfig {
  fieldsHint: string;
  noteInstruction: string;
  /** Regulă specială pentru expiryDate, prepended la „Reguli" în prompt. */
  expiryRule?: string;
}

const TALON_EXPIRY_RULE = `expiry_date pentru "talon" = data ULTIMEI inspecții ITP, citită EXCLUSIV de pe ȘTAMPILA CEA MAI DE JOS din tabelul „INSPECȚII TEHNICE PERIODICE" (anexă, partea dreaptă a talonului).

  PROCEDURĂ:
  1. Localizează tabelul ITP. Are 4-5 rânduri: primul TIPĂRIT (mașina nouă), restul completate la fiecare inspecție prin ȘTAMPILĂ + DATĂ SCRISĂ DE MÂNĂ.
  2. Mergi de SUS în JOS și identifică ULTIMUL rând cu ștampilă RAR aplicată.
  3. Citește data DE PE ACEA ȘTAMPILĂ (cea mai de jos). Toate ștampilele de deasupra sunt expirate, IGNORĂ-LE.
  4. Format dată ștampilă: "ZZ.LL.AA" (an cu 2 cifre → adaugă "20" în față, ex: "15.04.28" → 2028) sau "ZZ.LL.AAAA".

  REASAMBLARE FRAGMENTATĂ: data e FRECVENT scrisă VERTICAL pe 2-3 linii în interiorul ștampilei (ex: "15." sus, "04." mijloc, "28" jos = 15.04.2028). Reasamblează cifrele aliniate vertical din aceeași ștampilă într-o singură dată.

  HOLOGRAMĂ: ștampila cea mai recentă e adesea peste o hologramă reflexivă. Descifrează cifrele scrise PESTE ea — au prioritate față de orice altă dată din document.

  NULL OBLIGATORIU dacă ștampila cea mai de jos există dar NU poți citi cu CERTITUDINE data:
  → expiry_date: null
  → în metadata pune: "itp_warning": "Nu am putut citi cu certitudine data ITP de pe ștampila cea mai de jos. Verifică talonul și completează manual data expirării ITP."

  INTERZIS:
  - NU folosi câmpul B (prima înmatriculare), I (înmatricularea curentă) sau I.1 (emiterea talonului): sunt din TRECUT.
  - NU folosi data tipărită din rând 1 dacă există ștampile pe rândurile următoare.
  - NU folosi o ștampilă mai veche dacă cea mai de jos e ilizibilă — pune null.
  - NU ghici. Null > dată inventată.

  Confuzii uzuale OCR: 0↔6, 0↔8, 1↔7, 2↔7. Dacă o dată pare în trecut pe o ștampilă recentă, recheck anul (ex. "2028" citit "2023").`;

/** Rubricile comune ale talonului și CIV-ului (Ordinul MAI 1454/2006), pe cheile din `documentFields.ts`. */
const CERTIFICATE_FIELDS_HINT =
  'marca (D.1), model (D.3, denumirea comercială), vin (E, 17 caractere, fără I/O/Q), category (J, ex. "M1"), data_prima_inmatriculare (B, ZZ.LL.AAAA; NU I sau I.1), an_fabricatie (doar pe CIV, la „Anul fabricației"; pe talon nu e tipărit, omite cheia), combustibil (P.3), cilindree_cm3 (P.1), putere_kw (P.2), masa_max_kg (F.1; NU G, masa în serviciu, tipărită lângă și mai mică), nr_locuri (S.1), culoare (R), serie_civ (seria cărții de identitate a vehiculului: o literă + 6 cifre; pe talon doar la câmpul Y, iar „Numărul certificatului" NU e seria CIV)';

const BILET_TRIMITERE_EXPIRY_RULE = `expiry_date pentru "bilet_trimitere" = data_emiterii + 30 zile (afecțiune ACUTĂ/SUBACUTĂ) sau + 90 zile (afecțiune CRONICĂ). Reguli CNAS Romania:

  1. Citește câmpul „Tip afecțiune" / „Acut" / „Subacut" / „Cronic" / „Acut-Subacut-Cronic" de pe bilet. De obicei e o casetă cu opțiuni bifate sau scrise „A"/„S"/„C".
  2. Dacă afecțiune e ACUTĂ sau SUBACUTĂ (sau "A" / "S" bifat): expiry_date = issue_date + 30 zile.
  3. Dacă afecțiune e CRONICĂ (sau "C" bifat): expiry_date = issue_date + 90 zile.
  4. Dacă tip-ul nu poate fi citit cu certitudine: alege 30 zile (conservator — userul setează manual dacă e cronic).
  5. Calculează expiry_date numeric (ZZ + 30 sau 90 → next month/months). Format final: YYYY-MM-DD.

  În metadata adaugă obligatoriu:
  - tip_afectiune: "acuta" | "subacuta" | "cronica" (sau null dacă nu poți citi)
  - diagnostic_cod: codul ICD-10/CIM-10 dacă apare (ex „I10", „M54.5", „K29.7")
  - specialitate: specialitatea/tipul investigației recomandată (ex „Cardiologie", „Ecografie abdominală", „Hemoleucogramă")
  - medic_emitent: numele medicului care a emis biletul (dacă apare lizibil)

  EXCEPȚIE: dacă pe document nu apare data emiterii, expiry_date rămâne null.`;

const TYPE_CONFIG: Partial<Record<DocumentType, TypeConfig>> = {
  bilet_trimitere: {
    fieldsHint:
      'tip_afectiune ("acuta" | "subacuta" | "cronica"), diagnostic_cod (ICD-10/CIM-10, ex „I10"), diagnostic_text (descrierea diagnosticului), specialitate (specialitatea/investigația recomandată), medic_emitent (numele medicului emitent), unitate_emitenta (cabinet/policlinică), serie_numar (serie + nr. bilet, regim special CNAS), tip_bilet ("specialitate" | "investigatii")',
    noteInstruction:
      'Listează: Tip bilet (consultație specialitate / investigații), Diagnostic + cod ICD-10, Specialitate/investigație recomandată, Tip afecțiune (acut/cronic) + valabilitate, Medic emitent, Unitate emitentă, Serie/număr. Max 15 rânduri.',
    expiryRule: BILET_TRIMITERE_EXPIRY_RULE,
  },
  talon: {
    fieldsHint: `${CERTIFICATE_FIELDS_HINT}, plate (câmpul A, format "B 123 ABC"), itp_expiry_date (formatul ZZ.LL.AAAA, DOAR dacă expiry_date e completat — vezi regula de mai jos despre ștampila ITP)`,
    noteInstruction:
      'Listează: marca/model, plate, VIN, capacitate cilindrică, proprietar (C.2.1, C.2.2), data primei înmatriculări (câmpul B), număr certificat. NU include date ITP în notă — sunt în expiry_date.',
    expiryRule: TALON_EXPIRY_RULE,
  },
  carte_auto: {
    fieldsHint: `${CERTIFICATE_FIELDS_HINT}, omologare (câmpul K)`,
    noteInstruction:
      'Listează: marca/model, VIN, serie CIV, an fabricație, capacitate cilindrică, putere. Max 10 rânduri.',
  },
  factura: {
    fieldsHint:
      'supplier (furnizor — din antet), invoice_number (numărul facturii), amount (total de plată), due_date (scadență ZZ.LL.AAAA), period (perioada de facturare)',
    noteInstruction:
      'Furnizor, Nr. factură, Sumă totală, Scadență, Perioadă facturare, Adresă livrare/consum, Nr. client/contract, detalii consum (dacă apar). Include toate valorile și identificatorii găsiți.',
  },
  contract: {
    fieldsHint: 'tip_contract (Chirie/Prestări servicii/Vânzare-cumpărare etc.), amount (valoare)',
    noteInstruction:
      'Tip contract, Valoare, Toate părțile contractante (nume, CNP/CUI, adrese), Durată, Perioadă, Obiect contract, Clauze importante. Include toți identificatorii și datele găsite.',
  },
  garantie: {
    fieldsHint: 'product_name (produsul garantat), serie_produs (seria/numărul de serie)',
    noteInstruction:
      'Produs, Serie/Nr. bon, Perioadă garanție, Vânzător, Magazin, Data cumpărare, Condiții garanție. Include toți identificatorii găsiți.',
  },
  abonament: {
    fieldsHint: 'service_name (serviciul: Netflix/Spotify etc.), amount (suma lunară/anuală)',
    noteInstruction:
      'Serviciu, Sumă, Periodicitate, Data reînnoire, Nr. cont/abonat, Beneficii incluse. Include toate detaliile găsite.',
  },
  asigurare_personala: {
    fieldsHint:
      'tip_asigurare ("viata" | "sanatate" | "calatorie" — alege pe baza obiectului poliței), asigurator (Allianz/NN/Generali/Signal Iduna/Mondial Assistance etc.), policy_number (numărul poliței), prima (sumă + frecvență, ex "250 RON/lună"), suma_asigurata, beneficiar (DOAR pentru viață), tip_eveniment (DOAR pentru viață: deces/invaliditate/boli grave), pachet (DOAR pentru sănătate), spitale_partenere (DOAR pentru sănătate), plafon_anual (DOAR pentru sănătate), destinatie (DOAR pentru călătorie), perioada_voiaj (DOAR pentru călătorie), acoperiri (DOAR pentru călătorie)',
    noteInstruction:
      'Listează: Tip asigurare (viață/sănătate/călătorie), Asigurat, Asigurator, Nr. poliță, Sumă asigurată/plafon, Primă (sumă + frecvență), Perioadă valabilitate. Pentru viață adaugă: Beneficiar, Tip eveniment acoperit. Pentru sănătate: Pachet servicii, Spitale partenere, Plafon anual. Pentru călătorie: Destinație, Perioadă voiaj, Acoperiri (medical/bagaje/anulare). Max 20 rânduri.',
  },
};

function buildPrompt(
  typeLabel: string,
  config: TypeConfig | undefined,
  ocrText: string,
  hasImage: boolean,
  docType: DocumentType,
  metaOnly: boolean
): string {
  const fieldsInstruction = config?.fieldsHint
    ? `Câmpuri specifice pentru „${typeLabel}": ${config.fieldsHint}`
    : `Câmpuri utile în metadata: supplier, amount, invoice_number, tip_contract, policy_number, plate, vin, cnp, series, marca, model, due_date, period, insurer, bank, last4, lab, doctor, product_name — DOAR dacă le găsești`;

  const noteInstruction =
    config?.noteInstruction ??
    'Rezumat structurat cu informațiile cheie: identificatori (nr. document, serie, cod, poliță, VIN etc.), date importante, sume, nume și firme relevante. Format "Câmp: Valoare", câte un câmp pe rând. Max 15 rânduri. Omite informații administrative sau redundante.';

  // Textul OCR se injectează în două situații:
  // - text-only (fără vision) → e singura sursă;
  // - metaOnly (avem deja transcriere on-device bună) → e sursa primară, iar
  //   imaginea rămâne doar pentru dezambiguizare vizuală.
  // Când cerem transcriere de la AI (hasImage && !metaOnly) NU îl injectăm —
  // altfel AI crede că OCR-ul e deja făcut și sare peste secțiunea ===OCR===.
  const textSection =
    (!hasImage || metaOnly) && ocrText.trim()
      ? `\nText OCR (referință primară — sursa pe care lucrezi):\n---\n${ocrText.slice(0, MAX_OCR_CHARS)}\n---`
      : '';

  // Pentru tipuri permanente (certificate stare civilă, diplome, acte
  // proprietate etc.) instruim AI să nu inventeze o dată de expirare.
  // Documentele acestea NU expiră — orice dată găsită e data emiterii.
  const noExpiryRule = NO_EXPIRY_DOC_TYPES.has(docType)
    ? `\n\n━━━ DOCUMENT FĂRĂ EXPIRARE ━━━\nAcest tip de document NU are termen de expirare (e valabil permanent). PUNE OBLIGATORIU expiry_date: null în JSON. Dacă găsești o dată în document, e data emiterii sau o altă dată informativă — pune-o în issue_date sau în note, NICIODATĂ în expiry_date.`
    : '';

  const expirySection = config?.expiryRule
    ? `\n\n━━━ REGULĂ SPECIALĂ EXPIRY ━━━\n${config.expiryRule}`
    : noExpiryRule;

  const visionInstruction =
    hasImage && !metaOnly
      ? `\n\nIMPORTANT: documentul îți este furnizat ca IMAGINE. Trebuie să CITEȘTI imaginea direct prin vision și să produci O TRANSCRIERE PROPRIE (secțiunea ===OCR===). NU presupune că ai deja OCR — citește pixel cu pixel din imagine. Acoperă tot conținutul vizibil al documentului, nu doar un rezumat.`
      : '';

  const header = `Procesează acest document românesc.
Tip document: ${typeLabel}${textSection}${expirySection}${visionInstruction}`;

  const metaRules = `REGULI META:
- JSON strict valid, toate cele 4 chei (issue_date, expiry_date, note, metadata) prezente.
- ${fieldsInstruction}
- note: ${noteInstruction}
- Nu inventa valori. Dacă nu găsești o informație, pune null sau omite cheia din metadata.
- Datele în format YYYY-MM-DD.
- amount cu punct zecimal (ex: "123.45").`;

  // Mod economic: transcrierea există deja (OCR on-device) și e injectată mai
  // sus ca text de referință — cerem DOAR JSON-ul cu câmpuri, fără secțiunea
  // ===OCR===. Elimină până la ~3000 tokeni de output per pagină.
  if (metaOnly) {
    return `${header}

Ai PRIMIT deja transcrierea documentului în „Text OCR" de mai sus${hasImage ? ', plus imaginea documentului pentru verificare vizuală (ștampile, casete bifate, scris de mână)' : ''}.
NU retranscrie documentul. Răspunde EXCLUSIV cu JSON-ul de mai jos, fără marker-i, fără text în plus:

{
  "issue_date": "2024-03-15",
  "expiry_date": null,
  "note": "rezumat scurt structurat",
  "metadata": { "lab": "Synevo" }
}

(exemplul de mai sus e doar formatul — înlocuiește cu datele reale din documentul curent)

${metaRules}`;
  }

  return `${header}

Răspunsul TĂU trebuie să conțină AMBELE secțiuni de mai jos, în această ORDINE EXACTĂ. Folosește marker-ii pe linii separate, fără indentare:

===OCR===
[Antet]
Synevo - Laborator Bucuresti
[Pacient]
Ion Popescu, CNP 1234567890123
[Rezultate]
Hemoglobina: 14.5 g/dL (ref: 12.0-16.0)
Glucoza: 95 mg/dL (ref: 70-110)
[Concluzii]
Valori normale
===META===
{
  "issue_date": "2024-03-15",
  "expiry_date": null,
  "note": "rezumat scurt structurat",
  "metadata": { "lab": "Synevo" }
}

(exemplul de mai sus e doar formatul — înlocuiește cu datele reale din documentul curent)

REGULI OCR (după ===OCR===, ÎNAINTE de ===META===):
- OBLIGATORIU prezentă. Nu sări această secțiune.
- Transcrie TOT conținutul vizibil al documentului ca PLAIN TEXT (nu JSON, fără escape \\n, fără ghilimele wrapping). Linii noi normale.
- Păstrează ordinea naturală a citirii (sus → jos, stânga → dreapta).
- Grupează pe secțiuni cu titluri între paranteze pătrate când e relevant: [Antet], [Pacient], [Medic], [Date examen], [Rezultate], [Valori normale], [Concluzii], [Recomandări], [Diagnostic], [Tratament], [Semnătură], [Ștampilă]. Sări secțiunile care nu apar.
- Pentru tabele de analize: o linie per analiză, format „Nume analiză: Valoare Unitate (ref: Min–Max)".
- Pentru rețete: o linie per medicament, format „Denumire concentrație — doză, frecvență, durată".
- Pentru facturi/contracte/utilitare: liste linie cu linie, perechi „Câmp: Valoare".
- Include numere, coduri, CNP, serii, ștampile, semnături lizibile. Marchează pasajele ilizibile cu „[ilizibil]".
- NU rezuma. NU interpreta clinic. NU sări peste informații. Transcriere COMPLETĂ, structurată dar fidelă.
- Dacă documentul e gol/ilegibil complet → scrie doar: „[document gol sau ilegibil]".
- Fără markdown (**bold**, # heading). Doar text simplu cu marker-i "[Secțiune]".

${metaRules.replace('REGULI META:', 'REGULI META (după ===META===, până la sfârșit):')}`;
}

/**
 * Extrage valoarea unui string JSON dintr-un text potențial truncat, fără
 * a folosi `JSON.parse`. Suportă escape-uri standard (\\n, \\", \\\\, etc.)
 * și se oprește la prima ghilimea neescapată sau la sfârșitul stringului
 * dacă răspunsul a fost cut mid-value (response-ul lui Mistral cu max_tokens
 * atins). Returnează `undefined` dacă cheia nu apare în text.
 */
function extractJsonStringField(text: string, key: string): string | undefined {
  const keyRe = new RegExp(`"${key}"\\s*:\\s*"`);
  const m = keyRe.exec(text);
  if (!m) return undefined;
  let i = m.index + m[0].length;
  let out = '';
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      const next = text[i + 1];
      if (next === undefined) break; // truncat mid-escape
      if (next === 'n') out += '\n';
      else if (next === 't') out += '\t';
      else if (next === 'r') out += '\r';
      else if (next === '"') out += '"';
      else if (next === '\\') out += '\\';
      else if (next === '/') out += '/';
      else if (next === 'u') {
        const hex = text.slice(i + 2, i + 6);
        if (hex.length < 4) break;
        const code = parseInt(hex, 16);
        if (!Number.isNaN(code)) out += String.fromCharCode(code);
        i += 6;
        continue;
      } else {
        out += next;
      }
      i += 2;
      continue;
    }
    if (ch === '"') return out;
    out += ch;
    i += 1;
  }
  // String truncat — întoarcem ce am acumulat, e mai bine decât nimic.
  return out;
}

interface ParsedMeta {
  issue_date?: string | null;
  expiry_date?: string | null;
  note?: string | null;
  metadata?: Record<string, unknown>;
  ocr_text?: string | null;
}

function tryParseJson(text: string): ParsedMeta | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as ParsedMeta;
  } catch {
    return null;
  }
}

function buildResultFromParsed(parsed: ParsedMeta, ocrFallback?: string): ExtractResult {
  const metadata: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed.metadata ?? {})) {
    const value = typeof v === 'number' ? String(v) : v;
    if (typeof value === 'string' && value.trim()) metadata[k] = value.trim();
  }
  const ocrFromJson =
    typeof parsed.ocr_text === 'string' && parsed.ocr_text.trim()
      ? parsed.ocr_text.trim()
      : undefined;
  return {
    metadata,
    issue_date: typeof parsed.issue_date === 'string' ? parsed.issue_date : undefined,
    expiry_date: typeof parsed.expiry_date === 'string' ? parsed.expiry_date : undefined,
    note: typeof parsed.note === 'string' && parsed.note.trim() ? parsed.note.trim() : undefined,
    ocr_text: ocrFromJson ?? (ocrFallback?.trim() ? ocrFallback.trim() : undefined),
  };
}

interface MarkerMatch {
  name: 'OCR' | 'META';
  start: number; // index în response unde începe linia marker-ului
  end: number; // index după ultima literă a marker-ului (linia consumată)
}

const MARKER_RE = /^[ \t]*={3,}[ \t]*(OCR|META)[ \t]*={3,}[ \t]*$/gim;

function findAllMarkers(response: string): MarkerMatch[] {
  const out: MarkerMatch[] = [];
  MARKER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MARKER_RE.exec(response)) !== null) {
    out.push({
      name: m[1].toUpperCase() as 'OCR' | 'META',
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return out;
}

/**
 * Parsează răspunsul AI. Format așteptat:
 *
 *   ===OCR===
 *   ...transcriere plain text cu marker-i [Secțiune]...
 *   ===META===
 *   {...JSON cu issue_date, expiry_date, note, metadata...}
 *
 * Parser-ul e tolerant la ordinea marker-ilor: META poate veni înainte de OCR.
 *
 * Fallback-uri (în ordinea încercată):
 *   1. Un singur marker găsit → restul răspunsului e secțiunea complementară.
 *   2. Niciun marker, dar JSON pur cu cheie `ocr_text` inline (compat vechi).
 *   3. JSON parțial + regex extracție pentru ocr_text/note (response truncat).
 */
/** Exportat pentru teste — parsează răspunsul AI în ambele moduri (cu marker-i
 *  ===OCR===/===META===, sau JSON pur în modul metaOnly). */
export function parseResponse(response: string, ocrFallback?: string): ExtractResult {
  const markers = findAllMarkers(response);

  if (markers.length >= 2) {
    // Două (sau mai multe) marker-e: extragem secțiunea fiecăruia până la
    // următorul marker (sau EOF pentru ultimul).
    const sections: Partial<Record<'OCR' | 'META', string>> = {};
    for (let i = 0; i < markers.length; i++) {
      const cur = markers[i];
      const next = markers[i + 1];
      const sliceEnd = next ? next.start : response.length;
      const body = response
        .slice(cur.end, sliceEnd)
        .replace(/^[\r\n]+/, '')
        .replace(/[\r\n]+$/, '')
        .trim();
      // Dacă marker-ul apare de mai multe ori, păstrează ultima secțiune nevidă.
      if (body) sections[cur.name] = body;
    }

    const metaPart = sections.META ?? '';
    const ocrPart = sections.OCR ?? '';
    const parsed = tryParseJson(metaPart);
    if (parsed) {
      return buildResultFromParsed(parsed, ocrPart || ocrFallback);
    }
    const issueDate = extractJsonStringField(metaPart, 'issue_date');
    const expiryDate = extractJsonStringField(metaPart, 'expiry_date');
    const note = extractJsonStringField(metaPart, 'note');
    return {
      metadata: {},
      ocr_text: ocrPart || ocrFallback || undefined,
      note: note && note.trim() ? note.trim() : undefined,
      issue_date: issueDate || undefined,
      expiry_date: expiryDate || undefined,
    };
  }

  if (markers.length === 1) {
    // Un singur marker: secțiunea găsită e după marker; restul (înainte) e
    // probabil secțiunea complementară. Pentru OCR-only response, considerăm
    // că tot ce e după marker e OCR și tot ce e înainte încercăm JSON.
    const m = markers[0];
    const before = response.slice(0, m.start).trim();
    const after = response
      .slice(m.end)
      .replace(/^[\r\n]+/, '')
      .replace(/[\r\n]+$/, '')
      .trim();
    if (m.name === 'OCR') {
      const parsed = tryParseJson(before);
      if (parsed) return buildResultFromParsed(parsed, after || ocrFallback);
      return { metadata: {}, ocr_text: after || ocrFallback || undefined };
    }
    // META primary
    const parsed = tryParseJson(after) ?? tryParseJson(before);
    return buildResultFromParsed(parsed ?? { metadata: {} }, before || after || ocrFallback);
  }

  // Niciun marker — răspuns JSON pur: modul metaOnly (transcrierea o avem deja
  // pe device, o punem din `ocrFallback`) sau formatul vechi.
  const parsed = tryParseJson(response);
  if (parsed) return buildResultFromParsed(parsed, ocrFallback);

  // JSON truncat — extragere regex best-effort.
  const jsonMatch = response.match(/\{[\s\S]*/);
  const rawText = jsonMatch ? jsonMatch[0] : response;
  const ocrText = extractJsonStringField(rawText, 'ocr_text') ?? ocrFallback;
  const noteField = extractJsonStringField(rawText, 'note');
  const issueDate = extractJsonStringField(rawText, 'issue_date');
  const expiryDate = extractJsonStringField(rawText, 'expiry_date');
  return {
    metadata: {},
    ocr_text: ocrText && ocrText.trim() ? ocrText.trim() : undefined,
    note: noteField && noteField.trim() ? noteField.trim() : undefined,
    issue_date: issueDate || undefined,
    expiry_date: expiryDate || undefined,
  };
}

/**
 * Cache de sesiune pentru extracțiile AI: cheia e (tip + conținutul exact al
 * imaginii/textului trimis). Acoperă cazul real „rulez AI din nou pe același
 * document" (edit → «Trimite la AI» a doua oară, sau add cu aceleași pagini) —
 * apelul devine gratuit. Deliberat NEpersistat: un tabel nou ar trebui propagat
 * în backup + cloudSync, iar valoarea e strict intra-sesiune.
 */
const MAX_CACHE_ENTRIES = 20;
const extractionCache = new Map<string, ExtractResult>();

async function buildCacheKey(
  type: DocumentType,
  ocrText: string,
  imageBase64?: string
): Promise<string | null> {
  try {
    const payload = `${type}|${ocrText}|${imageBase64 ?? ''}`;
    const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, payload);
    return digest;
  } catch {
    return null;
  }
}

function cacheGet(key: string | null): ExtractResult | undefined {
  if (!key) return undefined;
  return extractionCache.get(key);
}

function cacheSet(key: string | null, value: ExtractResult): void {
  if (!key) return;
  if (extractionCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = extractionCache.keys().next().value;
    if (oldest !== undefined) extractionCache.delete(oldest);
  }
  extractionCache.set(key, value);
}

/** Golește cache-ul de extracții (util în teste sau la schimbarea providerului). */
export function clearExtractionCache(): void {
  extractionCache.clear();
}

/**
 * Extrage câmpuri structurate din document.
 * Când imageBase64 e furnizat, trimite imaginea la AI (vision) pentru rezultate mai bune.
 * Fallback automat la text-only dacă imaginea lipsește sau modelul nu suportă vision.
 *
 * Optimizări de cost (vezi constantele din capul fișierului):
 * - dacă `ocrText` e deja o transcriere bună (≥ `MIN_OCR_CHARS_FOR_META_ONLY`),
 *   nu mai cerem AI-ului secțiunea ===OCR===, ci doar JSON-ul de câmpuri;
 * - modelul vision „greu" (pixtral-large) se folosește doar pentru tipurile cu
 *   scris de mână / ștampile (`HIGH_VISION_TIER_TYPES`);
 * - rezultatele se memorează pe durata sesiunii (cache pe hash-ul payload-ului).
 */
export async function extractFieldsWithLlm(
  type: DocumentType,
  ocrText: string,
  imageBase64?: string
): Promise<ExtractResult> {
  const cacheKey = await buildCacheKey(type, ocrText, imageBase64);
  const cached = cacheGet(cacheKey);
  if (cached) {
    console.warn('[ocrLlmExtractor] rezultat din cache (apel AI evitat)');
    return cached;
  }

  const typeLabel = DOCUMENT_TYPE_LABELS[type] ?? type;
  const config = TYPE_CONFIG[type];
  const hasImage = !!imageBase64;
  const metaOnly = ocrText.trim().length >= MIN_OCR_CHARS_FOR_META_ONLY;
  const prompt = buildPrompt(typeLabel, config, ocrText, hasImage, type, metaOnly);

  const systemPrompt = metaOnly
    ? `Ești un expert care procesează documente românești. Răspunzi EXCLUSIV cu JSON valid (issue_date, expiry_date, note, metadata), fără text în plus și fără să retranscrii documentul.`
    : `Ești un expert care procesează documente românești. Răspunzi EXACT în formatul cerut, cu marker-ii ===OCR=== și ===META=== pe linii separate. Secțiunea OCR este OBLIGATORIE și trebuie să conțină transcrierea completă a documentului în plain text (fără JSON). Secțiunea META conține JSON-ul cu câmpurile structurate.`;

  // Fără secțiunea OCR, output-ul e doar JSON-ul de câmpuri → ~600 tokeni ajung.
  const maxTokens = metaOnly ? 700 : 3500;

  let response: string;
  if (imageBase64) {
    response = await sendAiRequestWithImage(
      systemPrompt,
      prompt,
      imageBase64,
      'image/jpeg',
      maxTokens,
      visionTierForType(type)
    );
  } else {
    response = await sendAiRequest(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
      metaOnly ? 700 : 3000
    );
  }

  const parsed = parseResponse(response, metaOnly ? ocrText : undefined);
  // Textul citit pe telefon e primul: transcrierea AI-ului poate repeta greșeala lui.
  const read = reconcileWithText(type, [ocrText, parsed.ocr_text ?? ''], {
    fields: parsed.metadata,
    issueDate: parsed.issue_date,
    expiryDate: parsed.expiry_date,
  });
  const result: ExtractResult = {
    ...parsed,
    metadata: read.fields,
    issue_date: read.issueDate,
    expiry_date: read.expiryDate,
  };
  // Safety net: dacă tipul nu are expirare, ignorăm orice expiry_date pe care
  // AI l-ar fi returnat (în ciuda instrucțiunilor din prompt).
  if (NO_EXPIRY_DOC_TYPES.has(type)) {
    result.expiry_date = undefined;
  }
  if (!result.ocr_text) {
    console.warn(
      `[ocrLlmExtractor] AI nu a returnat ocr_text. Tip=${type}, response.length=${response.length}, response[0..400]=${response.slice(0, 400)}`
    );
  } else {
    console.warn(
      `[ocrLlmExtractor] AI a returnat ocr_text (${result.ocr_text.length} char), note=${result.note?.length ?? 0} char, response.length=${response.length}, metaOnly=${metaOnly}`
    );
  }
  cacheSet(cacheKey, result);
  return result;
}
