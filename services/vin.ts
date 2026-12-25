/**
 * Seria de șasiu (VIN), după aceleași reguli ca pe asigra.ro (`VinCharacters`, `VehicleDataValidator`):
 * o serie standard (ISO 3779) are 17 caractere și nu conține literele I, O și Q, ca să nu fie
 * confundate cu 1 și 0. Vehiculele vechi pot avea serii mai scurte, cu orice literă.
 */
const VIN_LENGTH = 17;
const MIN_LENGTH = 6;

/** Sub atâtea cifre, 17 caractere la rând sunt un text oarecare, nu o serie. */
const MIN_DIGITS = 4;

export function normalizeVin(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Ce e greșit la o serie scrisă de om, sau null. Gol = nimic de verificat. */
export function vinProblem(value: string | undefined): string | null {
  const vin = normalizeVin(value ?? '');
  if (!vin) return null;
  if (vin.length < MIN_LENGTH || vin.length > VIN_LENGTH) {
    return `Seria de șasiu are ${VIN_LENGTH} caractere (ai ${vin.length}). E pe talon, la rubrica E.`;
  }
  if (vin.length === VIN_LENGTH && /[IOQ]/.test(vin)) {
    return 'Seria de șasiu nu poate conține literele I, O sau Q. Probabil este cifra 1 sau 0.';
  }
  return null;
}

/** Pentru o serie citită din poză: literele imposibile sunt cifre citite greșit. */
export function repairVin(value: string): string {
  const vin = normalizeVin(value);
  return vin.length === VIN_LENGTH ? vin.replace(/I/g, '1').replace(/[OQ]/g, '0') : vin;
}

/** Seria dintr-un text OCR: după etichetă (E, VIN, NIV, „număr de identificare"), apoi oriunde. */
export function findVin(text: string): string | null {
  const spaced = `(?:[A-Z0-9][ \\t\\-]?){${VIN_LENGTH}}`;
  const patterns = [
    new RegExp(
      `num[ăa]r(?:ul)?\\s*de\\s*identificare(?:\\s*al)?(?:\\s*vehiculului)?[\\s:.\\-]*(${spaced})(?![A-Z0-9])`,
      'gi'
    ),
    new RegExp(`\\b(?:NIV|VIN)\\b[\\s:.\\-]*(${spaced})(?![A-Z0-9])`, 'gi'),
    new RegExp(`(?:^|[\\s|])E[\\s.:]+(${spaced})(?![A-Z0-9])`, 'gm'),
    new RegExp(`\\b([A-Z0-9]{${VIN_LENGTH}})\\b`, 'g'),
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const vin = repairVin(match[1]);
      const digits = vin.replace(/\D/g, '').length;
      // Cel puțin trei litere: altfel CNP-ul și alte numere lungi ar trece drept serie.
      if (vin.length === VIN_LENGTH && digits >= MIN_DIGITS && VIN_LENGTH - digits >= 3) return vin;
    }
  }
  return null;
}
