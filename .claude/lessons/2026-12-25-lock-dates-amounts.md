---
date: 2026-12-25
tags: [app-lock, modal, date, timezone, ocr, filesystem, android, testing]
trigger: cod care blochează aplicația, calculează zile, citește sume din OCR sau șterge fișiere
---

# Ce trece de teste, dar nu de telefon: blocare, zile, sume, ștergere

## Probleme și reguli
- **Un strat din `_layout.tsx` stă sub ferestrele native.** Cu o poză pe tot ecranul,
  blocarea exista, dar nu se vedea. → Ce trebuie să acopere tot trece prin `TopOverlay`.
- **`active` nu înseamnă „revenit din fundal”.** Închiderea promptului Face ID trece prin
  inactiv → activ: ecranul îl cerea din nou la nesfârșit, iar `expo-share-intent` uita fișierul
  primit. → Reacționează doar după un `background`.
- **SecureStore supraviețuiește reinstalării pe iOS** și nu se poate citi cu telefonul blocat. →
  Blocarea veche se ignoră într-o instalare goală; o citire eșuată se reia la deschidere.
- **`toISOString()` e ziua UTC**, iar `new Date('2026-01-05')` e miezul nopții UTC. →
  `services/localDate.ts` + `daysUntilExpiry()` (păzit de ast-grep, `no-utc-today`).
- **`\d+[.,]\d{2}` nu citește „1.234,56”.** → `services/ocr/money.ts`.
- **Bon de carburant la 0,01 RON/L:** o virgulă pierdută („45230 L”) trecea neobservată, fiindcă
  prețul pe litru se calcula din aceeași greșeală. → Trei valori legate printr-o înmulțire se verifică
  împreună (`services/ocr/fuelAmounts.ts`); imposibil și nereparabil = câmp gol.
- **Un acronim fără `\b` se găsește în orice** (`ct` în „factură”). → Limite de cuvânt și
  cel puțin un indicator de context.
- **`deleteAsync` eșuează pentru fișierele din `tmp/`** (verifică `<fișier>/..`). → API-ul nou
  (`File` / `Directory`). O ștergere raportează ce n-a reușit; așa s-a și găsit.
- **`nestedScrollEnabled` pe WebView** ia toate gesturile de la lista-părinte (Android).

## Aplicabil
Bucla Face ID și ștergerea din `tmp/` au apărut doar în simulator, cu toate testele verzi.
Pentru blocare: Face ID înrolat + `pearl.nomatch` + „Cancel”, nu doar potrivirea reușită.
