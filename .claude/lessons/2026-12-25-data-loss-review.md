---
date: 2026-12-25
tags: [sharing, cloudkit, backup, restore, sqlite, transaction, data-loss, testing]
trigger: cod care sincronizează, importă, restaurează sau șterge fișiere
---

# O copie rămasă în urmă nu e o editare; „nu pot citi” nu e „nu există”

## Problemă
Un review a găsit peste 20 de căi prin care dispăreau date fără nicio eroare. Aproape toate
aveau una dintre cauzele de mai jos.

## Cauză → Regulă
- **Starea locală trimisă întreagă.** Un telefon offline punea la loc valori vechi și golea ce
  completase celălalt. → Se trimite doar ce diferă de ultima sincronizare (`changedSince`), iar
  la primire ce n-a plecat încă rămâne (`mergeFields`). Baza e `cloud_records.synced_fields`.
- **Eroare de citire tratată ca absență.** Meta necitibil = „nu există backup” → garda de
  scădere sărită; hash `null === null` = „fișiere identice”. → Separă lipsa de eșec.
- **Eșecuri doar în `console.warn`.** Restaurarea spunea „succes” cu fișiere lipsă. → Numără-le
  în rezultat și arată-le (`RestoreResult`).
- **Fișier șters după calea din rând.** Două rânduri pot avea aceeași cale (import, poza nouă
  la aceeași cale în iCloud). → `deleteUnreferencedFiles`; nu șterge o cale refolosită.
- **Import care suprascrie.** → Importul adaugă doar ce lipsește; scrierea e atomică
  (`writeFileBytes`), fiindcă un fișier existent nu mai e atins.
- **Ștergere înainte de înlocuire.** Re-extracția AI ștergea tot, apoi afla că răspunsul e tăiat.
  → Șterge abia când ai ce pune în loc, și nu ce a corectat userul.
- **Două tranzacții pe aceeași conexiune.** → Doar `runInTransaction` (păzit de ast-grep).
- **Starea din ecran într-o buclă async.** Fiecare pagină scanată o înlocuia pe precedenta. →
  Citește rândul din DB la fiecare pas (`attachFileToDocument`).

## Aplicabil
Testele rulează fluxul întreg: `sharingTwoPhones.test.ts` (două telefoane, server CloudKit în
memorie), `backupDataLoss.test.ts`, `localDataLoss.test.ts`. O regulă nouă de sincronizare se
testează acolo, nu doar pe payload-ul trimis.
