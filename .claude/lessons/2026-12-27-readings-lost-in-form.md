---
date: 2026-12-27
tags: [ocr, ai, talon, itp, form, classifier, prompt, regression]
trigger: valori OCR/AI puse într-un formular; prompt cu valori de exemplu; clasificare de tip; citit scris de mână cu AI; extractor nou în `services/ocr/`
---

# Citit corect nu înseamnă ajuns corect în fișă

## Problemă
Un talon avea în fișă seria de șasiu, anul (2020 în loc de 2016) și masa greșite. „Trimite documentul la AI"
spunea că e ITP, apoi nu schimba nimic, iar data ITP de pe ștampilă nu se citea.

## Cauză
- AI-ul și OCR-ul citeau corect, dar `{ ...citit, ...fișa }` păstra în tăcere valorile vechi. La date era
  invers: citirea ștergea în tăcere data confirmată de om.
- „2020" era valoarea de exemplu din prompt, copiată de modelul mic. „1490" era din „Masa proprie max.", la
  Observații.
- Clasificatorul întreba AI-ul și când documentul își spune singur tipul (rubricile D.1, F.1, P.1).
- Pe poza întreagă, o dată scrisă de mână pe 5 mm nu se citește (null, după 42 s). Pe tabelul decupat și
  mărit, același model o citește în 5–10 s.
- Etichetele căutate cu `[aă]` nu prind „Valabilå" sau „urmätoarei": așa citește ML Kit.

## Regulă
- O citire ajunge în formular doar prin `services/fieldReview.ts`: golurile se completează, diferențele le
  alege omul (`FieldReviewCard`), ce a scris acum rămâne. Păzit de `reading-merge-audit.js`.
- Ce e tipărit cu cod sau are cifră de control (rubrici, MRZ, CNP) nu se întreabă la AI
  (`certainDocumentType`).
- În prompt nu se pun valori de exemplu plauzibile. Răspunsul fără poză se verifică cu textul
  (`dropUngrounded`): o valoare cu cifre care nu e în document se aruncă.
- Un detaliu mic se trimite decupat, cu o singură întrebare, nu ca parte din pagina întreagă.
- Înainte de `regex` pe etichete: `foldDiacritics` + `joinDates`. Când etichetele sunt despărțite de valori,
  ajută textul așezat (`layoutText`) sau o regulă pe date (perioadă de 12 luni minus o zi).
- Extractor nou → mostră cu date inventate trecută prin ML Kit real, în `__tests__/fixtures/mlkit/`.
  Un text scris de mână în test nu are greșelile OCR-ului.

## Aplicabil
Orice document citit cu OCR sau AI; orice ecran care pune valori citite într-un formular.
