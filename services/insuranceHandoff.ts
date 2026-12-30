/**
 * Datele pentru o ofertă RCA trimise pe asigra.ro („Compară oferte RCA").
 *
 * Singurul loc din aplicație care trimite date din documente către asigra.ro:
 * - pleacă DOAR câmpurile numite aici, din talon / CIV / RCA / ITP și, dacă
 *   userul alege un proprietar, din buletin, permis și fișa persoanei, sau fișa firmei. Niciodată poze,
 *   text OCR, note, `private_notes` sau date medicale — nu se serializează un `Document`. Ce lipsește din
 *   fișa unui act se citește pe telefon din textul lui OCR; pleacă doar valoarea câmpului;
 * - pleacă DOAR la apăsarea butonului din ecranul `oferta-rca`, care arată fiecare
 *   valoare înainte;
 * - datele merg în corpul cererii; URL-ul deschis în browser are doar un token
 *   valabil 10 minute, o singură dată (asigra: ADR 0035).
 */
import { ASIGRA_URL } from '@/constants/AppLinks';
import type { Company, Document, Person } from '@/types';
import { getDocumentById, getDocumentsByEntity, getEntityLinks } from './documents';
import { getCompanies, getPersons, getVehicles } from './entities';
import { getFuelRecords } from './fuel';
import { getInsuranceOfferQuery, type InsuranceOfferPlacement } from './insuranceOffers';
import { completeCertificateFields } from './ocr/certificate';
import { completeIdentityPaper } from './ocr/identity';
import { formatIsoDateRo, resolveItpExpiry, talonItpNeedsReview } from './vehicleStatus';
import { repairVin, vinProblem } from './vin';

const TIMEOUT_MS = 10_000;

export interface HandoffVehicle {
  licensePlate?: string;
  vin?: string;
  brand?: string;
  model?: string;
  category?: string;
  fuel?: string;
  yearOfConstruction?: number;
  engineDisplacement?: number;
  enginePower?: number;
  totalWeight?: number;
  seats?: number;
  /** Seria cărții de identitate a vehiculului (rubrica Y pe talonul vechi). */
  civSeries?: string;
  /** Rubrica B, AAAA-LL-ZZ. */
  firstRegistration?: string;
  itpExpiresOn?: string;
}

export interface HandoffOwner {
  type: 'person' | 'company';
  lastName?: string;
  firstName?: string;
  cnp?: string;
  idSeries?: string;
  idNumber?: string;
  idIssuedBy?: string;
  idIssuedOn?: string;
  /** Rubrica 10 din permis, categoria B, AAAA-LL-ZZ. */
  licenseObtainedOn?: string;
  businessName?: string;
  cui?: string;
  registryNumber?: string;
  address?: string;
  phone?: string;
  email?: string;
}

export interface RcaHandoffData {
  vehicle: HandoffVehicle;
  policyEndsOn?: string;
  mileage?: number;
}

export interface HandoffOwnerOption {
  /** `person:<id>` / `company:<id>` */
  key: string;
  name: string;
  /** null = nu are în aplicație datele minime (buletin / CUI). */
  owner: HandoffOwner | null;
}

/** Câmp afișat în ecranul de confirmare — exact ce pleacă. */
export interface HandoffField {
  label: string;
  value: string;
}

function clean(value: string | undefined, max: number): string | undefined {
  const text = value?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : undefined;
}

/** „1.498 cm³", „1.498,00", „85,5", „1670 kg" → întreg pozitiv; altfel lipsește. */
export function parseWhole(value: string | undefined): number | undefined {
  const text = value?.replace(/\s+/g, '').match(/^\d+(?:[.,]\d+)*/)?.[0];
  if (!text) return undefined;
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  const mixed = text.includes('.') && text.includes(',');
  let normalized: string;
  if (mixed) {
    // Ambele semne: ultimul e zecimala, celălalt desparte miile.
    normalized = `${text.slice(0, last).replace(/[.,]/g, '')}.${text.slice(last + 1)}`;
  } else if (/^\d{1,3}(?:[.,]\d{3})+$/.test(text)) {
    normalized = text.replace(/[.,]/g, '');
  } else if ((text.match(/[.,]/g) ?? []).length > 1) {
    return undefined;
  } else {
    normalized = text.replace(',', '.');
  }
  const n = Math.round(Number(normalized));
  return Number.isFinite(n) && n > 0 && n < 10_000_000 ? n : undefined;
}

/** Doar date reale: „2023-02-30" (citit greșit) nu pleacă. */
function isoDate(value: string | undefined): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : undefined;
}

/** Datele din fișe sunt scrise ca pe document, ZZ.LL.AAAA. */
function isoFromRo(value: string | undefined): string | undefined {
  return isoDate(value?.trim().replace(/^(\d{2})[./-](\d{2})[./-](\d{4})$/, '$3-$2-$1'));
}

/** Scoate cheile fără valoare, ca ecranul și cererea să arate doar ce există. */
function compact<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

/** Documentul în vigoare: cel care expiră ultimul, altfel oricare de tipul cerut. */
function current(docs: Document[], type: Document['type']): Document | undefined {
  const ofType = docs.filter(d => d.type === type);
  return (
    ofType
      .filter(d => isoDate(d.expiry_date))
      .sort((a, b) => b.expiry_date!.localeCompare(a.expiry_date!))[0] ?? ofType[0]
  );
}

/** Pură: din documentele mașinii → ce se poate trimite. */
export function buildVehicleHandoff(
  docs: Document[],
  plateNumber: string | undefined,
  mileage: number | undefined
): RcaHandoffData {
  // Talonul e documentul curent al mașinii; CIV-ul completează ce lipsește.
  const sources = [
    ...docs.filter(d => d.type === 'talon'),
    ...docs.filter(d => d.type === 'carte_auto'),
  ].map(d => completeCertificateFields(d.type, d.metadata, d.ocr_text));
  const rca = current(docs, 'rca');
  const from = (key: string): string | undefined =>
    sources.map(fields => fields[key]?.trim()).find(v => !!v);
  const itp = resolveItpExpiry(docs);
  // I, O și Q nu există într-o serie standard: rămase dintr-o citire veche, sunt 1 și 0. O serie
  // imposibilă nu pleacă deloc: tăiată la 17 caractere ar părea bună și ar fi a altei mașini.
  const vin = repairVin(from('vin') ?? '');
  const civ = from('serie_civ')?.replace(/\s/g, '').toUpperCase();

  return compact<RcaHandoffData>({
    vehicle: compact<HandoffVehicle>({
      licensePlate: clean(from('plate') ?? plateNumber ?? rca?.metadata?.plate, 20),
      vin: vin && !vinProblem(vin) ? vin : undefined,
      brand: clean(from('marca'), 50),
      model: clean(from('model'), 50),
      category: clean(from('category'), 20),
      // Doar din document: `vehicle.fuel_type` are implicit „diesel", deci poate fi o presupunere.
      fuel: clean(from('combustibil'), 60),
      yearOfConstruction: parseWhole(from('an_fabricatie')),
      engineDisplacement: parseWhole(from('cilindree_cm3')),
      enginePower: parseWhole(from('putere_kw')),
      totalWeight: parseWhole(from('masa_max_kg')),
      seats: parseWhole(from('nr_locuri')),
      // Exact ce acceptă asigra.ro; altceva ar ajunge acolo ca un câmp gol.
      civSeries: civ && /^[A-Z]\d{6}$/.test(civ) ? civ : undefined,
      firstRegistration: isoFromRo(from('data_prima_inmatriculare')),
      // O dată ITP citită automat și neconfirmată de user nu pleacă.
      itpExpiresOn: itp && !talonItpNeedsReview(itp.doc) ? isoDate(itp.iso) : undefined,
    }),
    policyEndsOn: isoDate(rca?.expiry_date),
    mileage,
  });
}

/**
 * Ce cere formularul de ofertă și nu avem în aplicație, cu locul de unde se poate lua. Fără lista asta,
 * un câmp gol pe asigra.ro pare o dată pierdută pe drum.
 */
export function missingFields(data: RcaHandoffData): HandoffField[] {
  const v = data.vehicle;
  const rows: [boolean, string, string][] = [
    [!!v.vin, 'Serie de șasiu (VIN)', 'Pe talon, rubrica E'],
    [!!v.totalWeight, 'Masă maximă', 'Pe talon, rubrica F.1'],
    [
      !!v.civSeries,
      'Serie CIV',
      'În cartea de identitate a mașinii, lângă codul de bare. Talonul nou nu o are; pe cel vechi e la rubrica Y',
    ],
    [!!v.firstRegistration, 'Prima înmatriculare', 'Pe talon, rubrica B'],
    [!!v.itpExpiresOn, 'Expirare ITP', 'Completează sau confirmă data ITP pe talon'],
    [!!data.policyEndsOn, 'Expirare RCA actual', 'Adaugă polița RCA la mașină'],
    [!!data.mileage, 'Kilometraj', 'Scrie kilometrii la o alimentare'],
  ];
  return unknown(rows);
}

/** La fel, pentru proprietar. Datele firmei le găsește asigra.ro după CUI. */
export function missingOwnerFields(o: HandoffOwner): HandoffField[] {
  if (o.type === 'company') return [];
  return unknown([
    [!!o.lastName && !!o.firstName, 'Nume și prenume', 'Completează-le în fișa buletinului'],
    [!!o.cnp, 'CNP', 'Lipsește din fișa buletinului sau are o cifră greșită'],
    [!!o.idNumber, 'Serie și număr act', 'Adaugă buletinul sau completează-i seria'],
    [
      !!o.idIssuedBy,
      'Eliberat de',
      'Pe buletin, la „Emisă de”; se trece în fișa lui, la „Emitent”',
    ],
    [!!o.idIssuedOn, 'Eliberat la', 'Pe buletin, prima dată de la „Valabilitate”'],
    [
      !!o.address,
      'Adresă',
      'Completează domiciliul în fișa buletinului, cu județ și localitate. Codul poștal îl caută asigra.ro',
    ],
    [
      !!o.licenseObtainedOn,
      'Data obținerii permisului',
      'Pe verso-ul permisului, coloana 10, rândul B; se trece în fișa lui, la „Obținut la”. Data de pe față e a cardului',
    ],
    [!!o.phone, 'Telefon', 'Completează-l la persoană, în Entități'],
    [!!o.email, 'Email', 'Completează-l la persoană, în Entități'],
  ]);
}

function unknown(rows: [boolean, string, string][]): HandoffField[] {
  return rows.filter(([known]) => !known).map(([, label, value]) => ({ label, value }));
}

/** Asigra poate căuta mașina doar după număr sau VIN. */
export function canHandOff(data: RcaHandoffData): boolean {
  return !!(data.vehicle.licensePlate || data.vehicle.vin);
}

/**
 * Pură: persoana + documentele ei → proprietarul de trimis, sau null fără act cu nume și CNP.
 * Telefonul și emailul se confirmă pe asigra.ro înainte de salvare (devin datele contului).
 */
export function buildPersonOwner(person: Person, docs: Document[]): HandoffOwner | null {
  const paper = (type: Document['type']) => {
    const doc = current(docs, type);
    return doc && completeIdentityPaper(doc);
  };
  const buletin = paper('buletin');
  const permis = paper('permis_auto');
  // Permisul are și el numele și CNP-ul; seria lui nu e a actului de identitate, deci nu pleacă.
  const from = (key: string): string | undefined => buletin?.fields[key] ?? permis?.fields[key];
  const cnp = from('cnp')?.replace(/\D/g, '');
  const lastName = clean(from('surname'), 100);
  if (!lastName && cnp?.length !== 13) return null;
  const id = buletin?.fields.series?.toUpperCase().match(/^\s*([A-Z]{2})\s*-?\s*(\d{6,7})\s*$/);

  return compact<HandoffOwner>({
    type: 'person',
    lastName,
    firstName: clean(from('given_names'), 100),
    cnp: cnp?.length === 13 ? cnp : undefined,
    idSeries: id?.[1],
    idNumber: id?.[2],
    idIssuedBy: clean(buletin?.fields.issuer, 100),
    idIssuedOn: isoDate(buletin?.issueDate),
    licenseObtainedOn: isoFromRo(permis?.fields.obtained_on),
    address: clean(buletin?.fields.address, 300),
    phone: clean(person.phone, 30),
    email: clean(person.email, 255),
  });
}

export function buildCompanyOwner(company: Company): HandoffOwner | null {
  const cui = clean(company.cui, 20);
  if (!cui) return null;
  return compact<HandoffOwner>({
    type: 'company',
    businessName: clean(company.name, 150),
    cui,
    registryNumber: clean(company.reg_com, 30),
  });
}

/** Mașina din ecranul de pornire: direct sau prin documentul RCA. */
export async function loadVehicleHandoff(source: {
  vehicleId?: string;
  documentId?: string;
}): Promise<{ name: string | null; data: RcaHandoffData }> {
  const doc = source.documentId ? await getDocumentById(source.documentId) : null;
  const vehicleId =
    source.vehicleId ??
    doc?.vehicle_id ??
    // Documentele primite prin partajare au legătura doar în junction table.
    (doc
      ? (await getEntityLinks(doc.id)).find(l => l.entityType === 'vehicle')?.entityId
      : undefined);
  const vehicle = vehicleId ? (await getVehicles()).find(v => v.id === vehicleId) : undefined;
  if (!vehicle) {
    // Poliță nelegată de o mașină: rămân numărul și expirarea de pe ea.
    return { name: null, data: buildVehicleHandoff(doc ? [doc] : [], undefined, undefined) };
  }
  const [docs, fuel] = await Promise.all([
    getDocumentsByEntity('vehicle_id', vehicle.id),
    getFuelRecords(vehicle.id),
  ]);
  const km = Math.max(0, ...fuel.map(r => r.km_total ?? 0));
  return {
    name: vehicle.name,
    data: buildVehicleHandoff(docs, vehicle.plate_number, km > 0 ? Math.round(km) : undefined),
  };
}

export async function loadOwnerOptions(): Promise<HandoffOwnerOption[]> {
  const [persons, companies] = await Promise.all([getPersons(), getCompanies()]);
  const people = await Promise.all(
    persons.map(async p => ({
      key: `person:${p.id}`,
      name: p.name,
      owner: buildPersonOwner(p, await getDocumentsByEntity('person_id', p.id)),
    }))
  );
  return [
    ...people,
    ...companies.map(c => ({ key: `company:${c.id}`, name: c.name, owner: buildCompanyOwner(c) })),
  ];
}

function fields(rows: [string, string | number | undefined][]): HandoffField[] {
  return rows
    .filter((r): r is [string, string | number] => r[1] !== undefined)
    .map(([label, value]) => ({ label, value: String(value) }));
}

export function vehicleFields({
  vehicle: v,
  policyEndsOn,
  mileage,
}: RcaHandoffData): HandoffField[] {
  return fields([
    ['Număr de înmatriculare', v.licensePlate],
    ['Serie de șasiu (VIN)', v.vin],
    ['Marcă', v.brand],
    ['Model', v.model],
    ['Categorie', v.category],
    ['Combustibil', v.fuel],
    ['An fabricație', v.yearOfConstruction],
    ['Cilindree (cm³)', v.engineDisplacement],
    ['Putere (kW)', v.enginePower],
    ['Masă maximă (kg)', v.totalWeight],
    ['Locuri', v.seats],
    ['Serie CIV', v.civSeries],
    ['Prima înmatriculare', v.firstRegistration && formatIsoDateRo(v.firstRegistration)],
    ['ITP valabil până la', v.itpExpiresOn && formatIsoDateRo(v.itpExpiresOn)],
    ['RCA valabil până la', policyEndsOn && formatIsoDateRo(policyEndsOn)],
    ['Kilometraj', mileage],
  ]);
}

export function ownerFields(o: HandoffOwner): HandoffField[] {
  return fields([
    ['Nume', o.lastName],
    ['Prenume', o.firstName],
    ['CNP', o.cnp],
    ['Serie și număr act', o.idNumber && `${o.idSeries} ${o.idNumber}`],
    ['Eliberat de', o.idIssuedBy],
    ['Eliberat la', o.idIssuedOn && formatIsoDateRo(o.idIssuedOn)],
    ['Permis obținut la', o.licenseObtainedOn && formatIsoDateRo(o.licenseObtainedOn)],
    ['Denumire firmă', o.businessName],
    ['CUI', o.cui],
    ['Nr. registrul comerțului', o.registryNumber],
    ['Adresă', o.address],
    ['Telefon', o.phone],
    ['Email', o.email],
  ]);
}

/**
 * Trimite datele și întoarce linkul de deschis în browser. Aruncă la orice eroare;
 * mesajul nu conține datele trimise.
 */
export async function sendRcaHandoff(
  data: RcaHandoffData,
  owner: HandoffOwner | null,
  placement: InsuranceOfferPlacement,
  controller: AbortController = new AbortController()
): Promise<string> {
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${ASIGRA_URL}/api/handoff/dosar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({ version: 1, ...data, ...(owner ? { owner } : {}) }),
      signal: controller.signal,
    });
    if (response.status !== 201) throw new Error(`asigra.ro a răspuns cu ${response.status}`);
    const { url } = (await response.json()) as { url?: unknown };
    const prefix = `${ASIGRA_URL}/din-dosar/`;
    // Deschidem doar linkul așteptat, nu orice adresă primită din răspuns.
    if (
      typeof url !== 'string' ||
      !url.startsWith(prefix) ||
      !/^[A-Za-z0-9]{40}$/.test(url.slice(prefix.length))
    ) {
      throw new Error('Răspuns neașteptat de la asigra.ro');
    }
    return `${url}?${getInsuranceOfferQuery('rca', placement)}`;
  } finally {
    clearTimeout(timer);
  }
}
