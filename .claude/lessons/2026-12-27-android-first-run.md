---
date: 2026-12-27
tags: [android, keyboard, layout, modal, calendar, notifications, share-intent, testing, regression]
trigger: ecran cu tastatură sau dialog centrat, măsurători de poziție, permisiuni, `Modal.onDismiss`, orice „merge pe iOS și compilează pe Android”
---

# Compilează pe Android nu înseamnă că merge

## Problemă
Codul Android era „gata” și compila în CI. Prima rulare pe un emulator (Android 16) a arătat: ora și
bateria albe pe alb, „Salvează” sub tastatură, dialogul de PIN lipit sus (și pe iOS), calendarul mereu
cu eroare, „Notificările sunt blocate” deși erau permise, aplicația închisă de un fișier distribuit
fără detalii.

## Cauză
- `measureInWindow` scade pe Android bara de stare; tastatura (`screenY`) și atingerile (`pageY`) nu.
- `KeyboardSafeView` punea stilul de centrare pe containerul din afară, nu pe cel cu conținutul.
- `getPermissionsAsync` răspunde `denied` pe Android și înainte de prima întrebare (`canAskAgain`).
- Un Android fără cont Google nu are niciun calendar.
- `Modal.onDismiss` nu se cheamă pe Android: pasul de după parolă nu mai venea.
- `expo-share-intent` folosea `!!` pe răspunsuri care pot lipsi, și numele fișierului primit drept cale.

## Regulă
- Poziție pe ecran → `measureTop()` (`components/ui/measureTop.ts`), nu `measureInWindow`.
- Pas după închiderea unui modal → `useModalDismissed()`.
- Permisiune „refuzată” = `denied` ȘI `!canAskAgain`.
- Cod nativ dintr-o bibliotecă, întărit prin `patches/` (patch-package).
- „Gata pe Android” = rulat pe emulator sau telefon, nu doar compilat în CI.

## Aplicabil
Orice ecran nou și orice modificare de layout. Emulatorul: imaginea `google_apis` arm64, fără fereastră.
