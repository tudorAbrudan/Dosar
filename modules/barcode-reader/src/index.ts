import { requireOptionalNativeModule } from 'expo-modules-core';

export interface ScannedCode {
  /** QR sau alt format (Code 39, Code 128, PDF417…). */
  isQr: boolean;
  text: string;
}

/** null într-un build făcut înainte de modul: documentul se adaugă oricum, doar fără coduri. */
const BarcodeReader = requireOptionalNativeModule<{
  readCodes(uri: string): Promise<ScannedCode[]>;
}>('BarcodeReader');

/**
 * Codurile QR și de bare dintr-o imagine de pe telefon, indiferent de rotație. Fără rețea.
 * @param uri file:// URI
 */
export async function readCodesFromImage(uri: string): Promise<ScannedCode[]> {
  return BarcodeReader ? BarcodeReader.readCodes(uri) : [];
}
