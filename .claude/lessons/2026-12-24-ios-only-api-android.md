---
date: 2026-12-24
tags: [react-native, android, ios, parity, alert, modal, native-module, regression]
trigger: funcție nouă sau meniu, modal, selector de fișiere, modul nativ ori text care pomenește App Store / Face ID / iPhone; orice `Platform.OS === 'ios'`
---

# Ce merge doar pe iOS dispare tăcut pe Android

## Problemă
La pregătirea versiunii Android, funcții întregi lipseau fără nicio eroare: „Adaugă PDF" din
meniul de atașamente, zoom-ul pe poze, afișarea PDF-urilor, tasta Înapoi în modale. Aplicația
nici n-ar fi pornit: `services/cloudStorage.ts` crea providerul iCloud la import.

## Cauză
- `Alert.alert` pe Android afișează cel mult 3 butoane și le aruncă pe celelalte.
- `Modal.onDismiss`, `maximumZoomScale`, `automaticallyAdjustKeyboardInsets` și `Alert.prompt`
  există doar pe iOS; pe Android sunt ignorate.
- WebView-ul Android nu afișează PDF.
- Selectorul de poze și cel de fișiere sunt altă aplicație pe Android: `AppState` trece în
  `background`, iar blocarea aplicației pornea după fiecare poză aleasă.
- Versiunea din App Store, comparată pe Android, ar fi blocat aplicația cu „Actualizare
  necesară" ori de câte ori Google aprobă mai târziu.

## Regulă
- Meniu cu >3 opțiuni sau număr variabil → `showActionMenu`.
- Galerie, fișiere, trimitere → `services/pickers.ts`.
- PDF → `components/document/PdfView`.
- Modul nativ → Swift și Kotlin, cu aceleași funcții.
- Diferență permisă → `constants/platformFeatures.ts`, cu alternativa de pe cealaltă platformă.

## Aplicabil
Orice modificare de UI sau de cod nativ. Păzit de `scripts/platform-parity-audit.js` și de
build-ul Android din CI (`.github/workflows/android.yml`).
