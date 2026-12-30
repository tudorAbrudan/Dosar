---
date: 2026-12-30
tags: [ocr, rca, handoff, identity, permis, regression]
trigger: date din fișa unui document trimise sau folosite în altă parte; extractor îmbunătățit pentru un tip de document care există deja la utilizatori; câmp nou din permis sau buletin
---

# Un extractor mai bun nu repară fișele deja salvate

## Problemă
Oferta RCA pleca fără numele, prenumele, emitentul și adresa proprietarului, deși buletinul era în aplicație.
Lista „Nu le avem în Dosar" vorbea doar despre mașină, deci golurile păreau date pierdute pe drum.

## Cauză
- Până la 3.20.1, din buletin se salvau doar CNP-ul, seria și adresa. Extractorul nou citește tot, dar numai la
  actele adăugate după el.
- Ca adresă se salva eticheta tipărită („/Adresse/Address"). Era o valoare, deci nimic n-o considera lipsă.
- Data obținerii permisului nu exista nicăieri. Data de pe față (4a) e a cardului: la un permis preschimbat arată
  un șofer începător.
- Seria CIV e tipărită singură, lângă codul de bare, iar tiparul cerea o etichetă în față.

## Regulă
- Extractor îmbunătățit → întreabă ce se întâmplă cu fișele vechi. Textul lor e în `ocr_text`: golurile se
  completează din el la folosire (`completeIdentityPaper`, `completeCertificateFields`), ce a scris omul rămâne.
- Testul pornește de la ce salva versiunea veche, nu de la o fișă completă scrisă de mână.
- O valoare imposibilă (etichetă în loc de adresă, CNP cu cifra de control greșită) se tratează ca lipsă și se
  spune omului; destinatarul ar arunca-o în tăcere.
- Permis: „de când conduce" = rubrica 10, categoria B, pe verso. Niciodată 4a.
- Tabelul de pe verso trecut prin ML Kit real pierde litera rândului la o poză înclinată: rândul B se recunoaște și
  după poziție (B1, B, C1, ordine fixă).

## Aplicabil
Oferta RCA și orice alt loc care refolosește câmpurile din documente (asistent, șabloane, export).
