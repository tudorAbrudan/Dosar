---
paths:
  - "services/backup.ts"
  - "services/cloudSync.ts"
  - "services/db.ts"
  - "app/(tabs)/setari.tsx"
  - "hooks/**"
---

# Backup & Restore Patterns

## Arhitectură

| Component | Stocare | Note |
|-----------|---------|------|
| Fișiere documente | Device local (`expo-file-system` DocumentsDirectory) | Sursă primară |
| Metadate (DB) | SQLite local (`expo-sqlite`) | Sursă primară |
| Backup | ZIP manual + automat: iCloud Drive pe iOS, Google Drive pe Android (`cloudSync.ts`) | Copie externă |
| Format backup | **ZIP** (fișier `.zip`) conținând manifest JSON + fișiere organizate | Version 16 (`exportBackup`) |

**Nu există backend pentru date.** Tot ce nu e pe device sau în iCloud e pierdut.

## Format export (structura de bază din version 5; curent: version 16)

Fișier: `acte_backup_YYYY-MM-DD.zip`

Structura ZIP:
```
acte_backup_2024-01-15.zip
├── backup.json           ← manifest complet
└── files/
    ├── <NumeEntitate>/
    │   └── <TipDocument>/
    │       └── <fisier.jpg|pdf>
    └── General/
        └── <TipDocument>/
            └── <fisier>
```

`backup.json` — structura completă:
```json
{
  "version": 5,
  "exportDate": "ISO string",
  "persons": [...],
  "properties": [...],
  "vehicles": [...],
  "cards": [...],
  "animals": [...],
  "companies": [...],
  "customTypes": [...],
  "documents": [...],
  "documentPages": [...],
  "fileMap": {
    "documents/relativ/pe/disk.jpg": "NumeEntitate/TipDocument/fisier.jpg"
  }
}
```

`fileMap` este un obiect `diskRelativePath → zipRelativePath` (în interiorul `files/`).

### Organizarea fișierelor în ZIP

- Fiecare fișier merge în `files/<NumeEntitate>/<TipDocument>/<filename>`
- Entitatea = persoana / vehiculul / proprietatea / animalul / firma / cardul asociat documentului; fallback: `General`
- Cardurile: folderul e `<nickname> ····<last4>` sau `Card ····<last4>`
- Caractere speciale din nume (`/ \ ? % * : | " < >`) → înlocuite cu `_`

## Export (`exportBackup()`)

1. Colectează în paralel: persons, properties, vehicles, cards, animals, companies, documents, documentPages, customTypes
2. Construiește `fileMap` (disk → zip path) pentru documente și pagini
3. Creează manifest JSON (`backup.json`)
4. Adaugă fișierele în ZIP sub `files/<zipRelPath>`
5. Arhiva se scrie fișier cu fișier (`zipFile.ts` → `zipStream.ts`), fără compresie; vârful de memorie e cel mai mare document, nu arhiva
6. Se deschide foaia de trimitere a sistemului

## Import (`importBackup()`)

Acceptă:
- **ZIP** (`application/zip`) — version 4 până la cea curentă (16)
- **JSON** (`application/json`) — format vechi (version 1–3), fișiere din câmpul `images`

Pași:
1. Picker fișier (ZIP sau JSON)
2. Pentru ZIP: extrage `backup.json` + fișiere pe disk (folosind `fileMap` din manifest pentru reverse-map zip→disk)
3. `applyManifest(payload)` — import **aditiv**, deduplicat DOAR față de datele existente dinainte de import (snapshot; rândurile din același fișier nu se contopesc între ele):
   - un rând existent cu ACELAȘI ID și aceeași cheie are prioritate; apoi:
   - Persoane/Proprietăți/Vehicule: by `name` (case-insensitive); Animale: `name + species`
   - Carduri: by `last4 + nickname`
   - Firme: by `cui` (primar) sau `name` (fallback)
   - CustomTypes: by `name`
   - Documente: `type + issue_date + expiry_date` e doar primul filtru; același document = același hash de fișier, sau (fără hash) aceleași entități și aceeași notă (`isSameDocument`)
   - Dosarul medical existent (același ID sau aceeași persoană) primește doar câmpurile goale; acordul AI, observațiile, conversațiile și reminderele de pe telefon nu se ating
4. ID-ul original se păstrează când e liber (nu există în tabel și nu e cunoscut de registrul de partajare); altfel ID nou + remap FK prin hărțile old→new
5. Import documentPages cu `document_id` remapat

### Restaurare cu înlocuire (`applyManifest(payload, { wipeFirst: true })`)

Folosită de `restoreFromCloud`. Într-o tranzacție: `wipeUserData()` → reinserare cu **ID-urile originale** (fără dedupe după nume — două entități „Dacia" rămân două; `services/restoreIds.ts` tratează ID-uri lipsă/duplicate) → `resetShareStateAfterWipe()`.

- **Izolată de partajarea CloudKit:** `isRestoreInProgress()` oprește push-urile spre zone (garda sincronă din `pushEntityToShare` / `pushDocumentToShare`, păzită de `restore-share-isolation-audit`); `syncSharedEntities` nu pornește cât rulează un import; restaurarea așteaptă sync-ul în curs. La final `restoreFromCloud` emite `cloud:restored`, iar `useSharingSync` re-descarcă zonele primite.
- **Registrul de partajare** (`shared_entities`, `cloud_records`, `pending_share_pushes`) nu e în backup și nu se șterge: zonele primite pierd token-ul (fetch complet la sync), coada de push se curăță, partajările proprii fără entitate primesc o eroare vizibilă (Partajare → „Revocă").
- **„Șterge toate datele"** (Setări) = `deleteAllUserData()`: aceeași ștergere + coada de upload, registrul rămâne.
- Funcțiile `create*` din servicii primesc `{ id }` opțional DOAR pentru restaurare/import.

## Reguli de implementare

- **Căi din fișiere externe:** orice cale citită dintr-un ZIP sau manifest trece prin `safeImportPath` (fără `..`, fără `SQLite/`); un fișier deja prezent pe telefon nu se suprascrie la import, de aceea scrierea e atomică (`writeFileBytes`)
- **Tranzacții:** doar prin `runInTransaction` (`services/dbTransaction.ts`)

- **Câmpuri noi în DB:** orice tabel sau coloană nouă se adaugă în `exportBackup()` (în manifest) și în `importBackup()` (în import loop)
- **Entitate nouă:** adaugă în manifest, în `buildFileMap()`, în deduplicare import și în `fileMap` reverse
- **Fișiere lipsă la export:** `readFileBytes` returnează `null` → fișierul e sărit, metadatele rămân în manifest
- **Version bump:** la orice modificare incompatibilă de schemă, incrementează `version` în `exportBackup()` și adaugă branch de compatibilitate în `importBackup()`
- **Progress:** UI cu ActivityIndicator pentru backup/restore (nu blocant)

## Istoricul versiunilor

| Version | Format | Schimbări |
|---------|--------|-----------|
| 1–3 | JSON | Fișiere în câmpul `images` |
| 4 | ZIP | `files/` cu cale relativă din disk |
| 5 | ZIP | `fileMap` explicit disk→zip; fișiere organizate pe entitate/tip; animals, companies, customTypes, documentPages |
| 6–16 | ZIP | tabele adăugate incremental (fuel, mentenanță, furnizori, medical, reminders, entity_order); v16: `documentEntities` |

## Testare manuală

1. Export complet → deschide ZIP → verifică structura `files/` și `backup.json`
2. Dezinstalare app → reinstalare → import ZIP → verifică toate entitățile + fișierele
3. Import cu fișier lipsă din ZIP → documentul apare, fără fișier atașat
4. Import ZIP version 4 (fără `fileMap`) → fișierele se restaurează corect

## Cloud backup în iCloud (Faza 2 — implementat)

### Arhitectură folder iCloud

```
iCloud Drive / Dosar /
├── manifest.json                    ← state-ul curent (suprascris)
├── manifest.meta.json               ← { version, hash, uploadedAt, deviceId, encrypted, encryption?: { salt, verify }, ... }
├── snapshots/
│   ├── manifest_YYYY-MM-DD.json
│   ├── meta_YYYY-MM-DD.json         ← meta-ul de la momentul snapshot-ului (salt + verificator)
│   └── pre-shrink_<ts>.json + pre-shrink-meta_<ts>.json
└── files/
    └── <uuid>.{jpg,pdf}             ← imutabile
```

### Versioning manifest cloud

Manifestul cloud are propriul `version` (separat de versiunea ZIP-urilor manuale, care e la 9). Pornește la 1 și incrementează la modificări incompatibile.

### Regulă critică — schemă DB

Orice modificare de schemă SQLite (tabel/coloană nouă, redenumire, ștergere) trebuie propagată în **TREI locuri**:

1. `services/db.ts` — migrare
2. `services/backup.ts` — `exportBackup()` (ZIP) și `applyManifest()` (folosit de `importBackup` și `cloudSync.restore`)
3. `services/cloudSync.ts` — `buildManifestPayload()` (ce urc) și implicit `applyManifest` la restore

### Servicii cloud

- `services/cloudStorage.ts` — alege cloudul: `react-native-cloud-storage` (iCloud) sau `services/googleDrive/` (Android). `exists` / `listDir` / `deleteFile` aruncă la eroare: „nu pot citi” nu înseamnă „nu există”
- `services/googleDrive/` — `auth.ts` (token, prin `modules/google-drive-auth`), `account.ts` (conectare), `client.ts` (API v3), `storage.ts` (căi → ID-uri). Testat cu `__tests__/helpers/fakeDrive.ts`
- `services/cloudSync.ts` — orchestrator (queue, upload manifest, snapshot, restore)
- `services/cloudCrypto.ts` — AES-256-GCM + PBKDF2 (opțional, configurabil)
- `services/manifestHash.ts` — serializare canonică + SHA-256 deduplication

### Edge cases

- iCloud delogat → status "unavailable", auto-backup pe pauză
- Quota plină → eroare clară, banner în Settings
- Restaurare incompletă → `RestoreResult` numără fișierele nedescărcate / lipsă și rândurile respinse; UI-ul le arată, manifestul întreg se păstrează ca `pre-shrink`, iar `processQueue` reîncearcă descărcarea
- Meta existent, dar necitibil → manifestul vechi se păstrează înainte de orice upload
- Pornirea criptării / parolă nouă → manifestul se urcă ÎNAINTEA fișierelor; la oprire → după toate (la restaurare, un fișier în clar sub un manifest criptat se recunoaște după conținut)
- `cloud_pending_deletes` → o cale refolosită de un fișier curent nu se mai șterge
- Offline upload → queue în `pending_uploads`, retry la următoarea acțiune
- Conflict cross-device → last-write-wins, banner pe celălalt device
- Criptare: pierderea parolei = pierderea backup-ului, by design
- Criptare pe telefon nou: salt + verificator în `manifest.meta.json` (`encryption`) → `unlockCloudBackupKey(parolă)` derivă cheia fără SecureStore-ul vechi; după restaurare telefonul preia flag-ul, parametrii și cheia backup-ului

### Testare manuală obligatorie

iCloud Documents nu funcționează complet pe simulator. Testarea completă necesită device fizic + cont iCloud activ.
