---
date: 2026-12-24
tags: [ios, scene-delegate, deep-link, share-extension, entitlements, regression]
trigger: modificare în SceneDelegate / AppDelegate, în Signing & Capabilities, sau orice flux pornit din alt loc decât aplicația (link din calendar, „Distribuie → Dosar")
---

# Linkurile și fișierele primite din afară se pierd fără nicio eroare

## Problemă
- Linkul `acte:///documente/<id>` din evenimentele de calendar doar aducea aplicația în față.
- În 3.18.1 și 3.19.0, „Distribuie → Dosar" deschidea aplicația fără fișierul trimis.

## Cauză
- De când există `UIApplicationSceneManifest`, UIKit nu mai cheamă
  `application(_:open:options:)`. Linkurile ajung la `scene(_:openURLContexts:)`, iar la pornire
  în `connectionOptions.urlContexts`; `SceneDelegate` nu le trata.
- `com.apple.security.application-groups` din `ios/Dosar/Dosar.entitlements` a ajuns listă goală
  (modificat din Xcode între două arhivări). Extensia scrie în App Group, aplicația nu are voie
  să citească, iar `UserDefaults(suiteName:)` întoarce `nil`, nu o eroare.

## Regulă
- `SceneDelegate` se schimbă doar în `scripts/patch-cloudkit-scene-delegate.js` și trimite mai
  departe orice link către `AppDelegate`.
- După orice umblat în Signing & Capabilities: `node scripts/share-intent-fallback-audit.js --strict`.
- Test înainte de release: un link `acte:///documente/<id>` și un fișier trimis din altă aplicație,
  cu Dosar închis și cu Dosar în fundal.

## Aplicabil
Fiecare release iOS. App Group-ul e păzit de `scripts/share-intent-fallback-audit.js`.
