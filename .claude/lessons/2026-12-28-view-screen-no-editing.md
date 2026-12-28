---
date: 2026-12-28
tags: [ux, documents, view-screen, regression]
trigger: când adaugi un buton pe un ecran de vizualizare sau muți o funcție între vizualizare și editare
---

# Ecranul de vizualizare nu modifică documentul

**Problemă:** detaliul documentului avea „+ Fișier nou”, deși modificările se fac din creion.

**Cauză:** meniul de atașare din `[id].tsx` era inaccesibil (cod mort). Reparația din iulie l-a făcut
vizibil (`canAddPage`) în loc să-l șteargă. A ajuns astfel o a doua cale de adăugare, care a
divergat de cea din editare (doar ea citea textul din PDF-ul adăugat).

**Regulă:** cod de editare inaccesibil pe un ecran de vizualizare se șterge, nu se expune. O singură
cale de modificare: editarea. `DocumentPhotoSection` cu `isEditing={false}` nu acceptă handlere de
editare (eroare de tip).

Și acțiunile care rescriu date ale documentului (ex. re-extragerea AI) stau în editare.

**Aplicabil:** `app/(tabs)/documente/[id].tsx`, orice ecran de detaliu cu un ecran de editare separat.
