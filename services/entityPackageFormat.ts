/**
 * Formatul pachetului de entitate: un ZIP pe care îl trimiți prin orice aplicație și pe
 * care Dosar îl citește la fel pe iPhone și pe Android.
 *
 *   dosar-pachet.json     manifestul (în clar sau criptat)
 *   Documente/…           fișierele, cu nume lizibile, ca să le poată deschide și cine
 *                         n-are aplicația
 *   date/0001.bin …       aceleași fișiere, când pachetul e protejat cu cod
 *
 * Conținutul vine din același whitelist ca partajarea iCloud (`getShareBundle`): fără
 * documente medicale, note private sau carduri. La citire nimic din pachet nu e de
 * încredere: poate fi făcut de oricine.
 */
import * as Crypto from 'expo-crypto';

import { MEDICAL_DOC_TYPES, STANDARD_DOC_TYPES } from '@/types';
import type { CloudEncryptionParams, DocumentType, EntityType } from '@/types';

import { SHAREABLE_ENTITY_TYPES, type ShareableEntityType } from './shareZones';
import { ENTITY_SYNC_FIELDS } from './sharing';

export const PACKAGE_MANIFEST = 'dosar-pachet.json';
const FORMAT = 'dosar-pachet';
const FORMAT_VERSION = 1;

export interface PackagePage {
  id: string;
  /** Calea din ZIP. */
  file: string;
}

export interface PackageDocument {
  id: string;
  type: DocumentType;
  issue_date?: string;
  expiry_date?: string;
  note?: string;
  metadata?: Record<string, string>;
  /** Numele tipului personalizat, când `type` e `custom`. */
  customType?: string;
  file?: string;
  pages: PackagePage[];
}

export interface PackagePayload {
  entity: { type: EntityType; id: string; fields: Record<string, string> };
  documents: PackageDocument[];
}

export interface PackageEncryption extends CloudEncryptionParams {
  iterations: number;
}

export interface PackageManifest {
  format: string;
  version: number;
  createdAt: string;
  /** Prezent = pachet protejat: `payload` lipsește, iar fișierele sunt criptate. */
  encryption?: PackageEncryption;
  payload?: unknown;
  /** Payload-ul criptat, base64. */
  sealed?: string;
}

// ── Codul de protecție ───────────────────────────────────────────────────────

/**
 * Codul are ~59 de biți aleatori, deci puține iterații ajung: ghicirea lui ar dura mii de
 * ani. Cu cele 100.000 de la parola de backup, telefonul ar sta blocat multe secunde.
 */
export const CODE_KDF_ITERATIONS = 10_000;
/** Limita la citire: un fișier făcut anume cu miliarde de iterații ar bloca aplicația. */
const MAX_KDF_ITERATIONS = 1_000_000;

/** Fără caractere care se confundă la dictat (0/o, 1/l/i). */
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const CODE_LENGTH = 12;

/**
 * Cod generat, nu ales de utilizator: fișierul rămâne în chat-uri și pe mail, unde o
 * parolă scurtă s-ar putea ghici offline. 12 caractere ≈ 59 de biți.
 */
export function generatePackageCode(): string {
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const byte of Crypto.getRandomBytes(CODE_LENGTH * 2)) {
      // Respinge capătul neuniform, altfel primele litere ar fi mai probabile.
      if (byte >= 256 - (256 % CODE_ALPHABET.length)) continue;
      code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      if (code.length === CODE_LENGTH) break;
    }
  }
  return code.match(/.{4}/g)!.join('-');
}

/** Codul tastat sau lipit de mână: fără spații, liniuțe și diferențe de majuscule. */
export function normalizePackageCode(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]/g, '');
}

// ── Citire strictă ───────────────────────────────────────────────────────────

const MAX_DOCUMENTS = 2000;
const MAX_PAGES = 500;
const MAX_TEXT = 20_000;
const MAX_METADATA_KEYS = 100;
const ID = /^[A-Za-z0-9_-]{1,200}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim().length > 0 ? v.slice(0, MAX_TEXT) : undefined;
const date = (v: unknown): string | undefined =>
  typeof v === 'string' && ISO_DATE.test(v) ? v : undefined;

const INVALID = 'Pachetul este invalid sau deteriorat.';

function id(v: unknown): string {
  if (typeof v !== 'string' || !ID.test(v)) throw new Error(INVALID);
  return v;
}

export function parseManifest(json: string): PackageManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error(INVALID);
  }
  if (!isObject(raw) || raw.format !== FORMAT || typeof raw.version !== 'number') {
    throw new Error(INVALID);
  }
  if (raw.version > FORMAT_VERSION) {
    throw new Error(
      'Pachetul a fost făcut cu o versiune mai nouă de Dosar. Actualizează aplicația.'
    );
  }
  const enc = raw.encryption;
  if (enc !== undefined) {
    if (!isObject(enc) || typeof enc.salt !== 'string' || typeof enc.verify !== 'string') {
      throw new Error(INVALID);
    }
    const n = enc.iterations;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_KDF_ITERATIONS) {
      throw new Error(INVALID);
    }
    if (typeof raw.sealed !== 'string') throw new Error(INVALID);
  }
  return raw as unknown as PackageManifest;
}

export function newManifest(): Pick<PackageManifest, 'format' | 'version' | 'createdAt'> {
  return { format: FORMAT, version: FORMAT_VERSION, createdAt: new Date().toISOString() };
}

const DOC_TYPES: ReadonlySet<string> = new Set<string>([...STANDARD_DOC_TYPES, 'custom']);

function parseMetadata(v: unknown): Record<string, string> | undefined {
  if (!isObject(v)) return undefined;
  const entries = Object.entries(v)
    .filter((e): e is [string, string] => typeof e[1] === 'string')
    .slice(0, MAX_METADATA_KEYS)
    .map(([k, val]) => [k.slice(0, 100), val.slice(0, MAX_TEXT)] as const);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function parseDocument(raw: unknown): PackageDocument | null {
  if (!isObject(raw)) throw new Error(INVALID);
  const docId = id(raw.id);
  if (typeof raw.type !== 'string') throw new Error(INVALID);
  // Expeditorul nu trimite documente medicale; unul strecurat aici ar porni extracția AI.
  if ((MEDICAL_DOC_TYPES as ReadonlySet<string>).has(raw.type)) return null;
  const pages = Array.isArray(raw.pages) ? raw.pages.slice(0, MAX_PAGES) : [];
  return {
    id: docId,
    // Tip apărut într-o versiune mai nouă: documentul se păstrează, ca „Altul".
    type: (DOC_TYPES.has(raw.type) ? raw.type : 'altul') as DocumentType,
    issue_date: date(raw.issue_date),
    expiry_date: date(raw.expiry_date),
    note: text(raw.note),
    metadata: parseMetadata(raw.metadata),
    customType: text(raw.customType)?.slice(0, 200),
    file: text(raw.file),
    pages: pages.map(p => {
      if (!isObject(p) || typeof p.file !== 'string') throw new Error(INVALID);
      return { id: id(p.id), file: p.file };
    }),
  };
}

/** @throws când lipsește ceva obligatoriu. Câmpurile necunoscute se ignoră. */
export function parsePayload(raw: unknown): PackagePayload {
  if (!isObject(raw) || !isObject(raw.entity) || !Array.isArray(raw.documents)) {
    throw new Error(INVALID);
  }
  const { type, fields } = raw.entity;
  if (
    typeof type !== 'string' ||
    !SHAREABLE_ENTITY_TYPES.includes(type as EntityType) ||
    !isObject(fields)
  ) {
    throw new Error(INVALID);
  }
  if (raw.documents.length > MAX_DOCUMENTS) throw new Error('Pachetul are prea multe documente.');
  const clean: Record<string, string> = {};
  for (const key of ENTITY_SYNC_FIELDS[type as ShareableEntityType]) {
    const value = text(fields[key]);
    if (value) clean[key] = value;
  }
  if (!clean.name) throw new Error(INVALID);
  const seen = new Set<string>();
  const documents: PackageDocument[] = [];
  for (const d of raw.documents) {
    const doc = parseDocument(d);
    if (!doc || seen.has(doc.id)) continue;
    seen.add(doc.id);
    documents.push(doc);
  }
  return {
    entity: { type: type as EntityType, id: id(raw.entity.id), fields: clean },
    documents,
  };
}
