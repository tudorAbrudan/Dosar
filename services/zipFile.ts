/** `zipStream` peste fișiere de pe disc (API-ul cu FileHandle din expo-file-system). */
import { File, type FileHandle } from 'expo-file-system';

import { ZipReader, ZipWriter, type ZipLimits } from './zipStream';

/** Arhivă nouă la `uri` (suprascrie). La eroare fișierul parțial e șters. */
export async function writeZipFile(
  uri: string,
  build: (zip: ZipWriter) => Promise<void>
): Promise<void> {
  const file = new File(uri);
  file.create({ overwrite: true, intermediates: true });
  const handle = file.open();
  try {
    const zip = new ZipWriter({ write: bytes => handle.writeBytes(bytes) });
    await build(zip);
    zip.finish();
    handle.close();
  } catch (e) {
    handle.close();
    file.delete();
    throw e;
  }
}

/** Deschide arhiva, o dă lui `use` și închide fișierul la final. */
export async function withZipFile<T>(
  uri: string,
  use: (zip: ZipReader) => Promise<T>,
  limits?: ZipLimits
): Promise<T> {
  const file = new File(uri);
  const handle: FileHandle = file.open();
  try {
    const source = {
      size: file.size,
      read(offset: number, length: number): Uint8Array {
        if (length === 0) return new Uint8Array(0);
        handle.offset = offset;
        return handle.readBytes(length);
      },
    };
    return await use(new ZipReader(source, limits));
  } finally {
    handle.close();
  }
}

/** Conținutul unui fișier local, sau null dacă lipsește ori nu poate fi citit. */
export async function readFileBytes(uri: string): Promise<Uint8Array | null> {
  try {
    const file = new File(uri);
    return file.exists ? await file.bytes() : null;
  } catch {
    return null;
  }
}

/**
 * Scrie un fișier întreg sau deloc: întâi alături, apoi mutat la locul lui. Un import nu
 * suprascrie ce există deja, deci un fișier tăiat (spațiu plin, aplicație închisă) n-ar
 * mai fi reparat niciodată.
 *
 * @throws când scrierea nu încape sau eșuează; la `uri` nu rămâne nimic parțial.
 */
export function writeFileBytes(uri: string, bytes: Uint8Array): void {
  const partial = new File(`${uri}.part`);
  try {
    partial.create({ overwrite: true, intermediates: true });
    partial.write(bytes);
    // Pe Android, o scriere care nu încape se oprește fără eroare.
    if (partial.size !== bytes.length) throw new Error('Spațiu insuficient pe telefon.');
    const target = new File(uri);
    if (target.exists) target.delete();
    partial.move(target);
  } catch (e) {
    const left = new File(`${uri}.part`);
    if (left.exists) left.delete();
    throw e;
  }
}
