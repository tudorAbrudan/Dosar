---
date: 2026-12-28
tags: [ocr, ai, dates, custom-types, regression]
trigger: când o valoare citită automat (OCR sau AI) ajunge într-o dată de expirare
---

# O expirare anterioară emiterii e citită greșit

**Problemă:** un certificat de căsătorie apărea expirat, cu o dată care nu există pe act.

**Cauză:** `NO_EXPIRY_DOC_TYPES` acoperă doar tipurile standard; un tip creat de om („Certificat
casatorie”) primea orice dată citită. AI-ul cu poză nu are filtrul de verificare cu textul.

**Regulă:** o dată citită automat trece și prin verificări care nu depind de tip sau de sursă.
`impossibleExpiry` (în `services/fieldReview.ts`) respinge expirarea anterioară emiterii, cu
excepția talonului. Orice cale nouă care scrie `expiry_date` din citire o folosește.
