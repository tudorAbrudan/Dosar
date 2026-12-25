---
date: 2026-12-24
tags: [ocr, ai, talon, rca, layout, vin, regression]
trigger: extragere de câmpuri dintr-un document cu rubrici codificate sau cu cod QR / de bare; orice prompt care explică AI-ului ce înseamnă o rubrică; modificare în `services/ocrLayout.ts`
---

# Ce e tipărit cu cod se citește după cod; AI-ul completează golurile

## Problemă
Oferta RCA pleca spre asigra.ro cu masa în serviciu (G) în locul masei maxime (F.1), fără prima
înmatriculare și fără seria CIV. La polița RCA, începutul valabilității era data emiterii.

## Cauză
- O poză înclinată cu 1–2° amesteca rândurile în textul „așezat" (`reconstructLayout`): valoarea unei
  rubrici ajungea lângă codul celei vecine, iar textul ăsta îl citea și AI-ul.
- Promptul avea definițiile greșite: B era „emiterea talonului", I.1 „prima înmatriculare". Corect
  (Ordinul MAI 1454/2006): B = prima înmatriculare, I = înmatricularea curentă, I.1 = emiterea.
- Răspunsul AI-ului suprascria mereu ce se citise pe telefon, fără nicio verificare.
- Datele „ghicite" (`extractDocumentInfo`) completau ce lipsea: ITP-ul devenea data emiterii.

## Regulă
- Rubrici tipărite, coduri QR și de bare → parser determinist (`services/ocr/certificate.ts`,
  `greenCard.ts`), cu întâietate față de AI (`reconcile.ts`). O valoare care e sigur a altei rubrici se
  aruncă: câmp gol, nu valoare greșită.
- O pagină adăugată la un document salvat nu-i schimbă tipul și nu-i rescrie datele: completează goluri
  (`typeWithAddedPage`, `readAddedCarPage`). Poza Cărții Verzi pusă la talon îl făcea RCA.
- O valoare imposibilă trimisă mai departe se omite, nu se taie la lungime: un VIN de 18 caractere tăiat la
  17 pare bun și e al altei mașini. Formatul e exact cel acceptat de destinatar.
- Definiția unei rubrici se ia din actul normativ, nu din memorie; site-urile se contrazic.
- Un `requireNativeModule` care aruncă la import e raportat fatal chiar și în `try` → modul care poate
  lipsi dintr-un build = `requireOptionalNativeModule`.
- Testele de OCR folosesc greșeli reale (litere chirilice, cod lipit de valoare, rânduri înclinate), cu
  date inventate: repo-ul e public.

## Aplicabil
Talon, CIV, RCA, CASCO și orice document cu rubrici fixe.
