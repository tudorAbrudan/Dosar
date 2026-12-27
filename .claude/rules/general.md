# Reguli generale

- **Limbă UI:** Toate textele vizibile utilizatorului sunt în română.
- **Platformă:** iOS și Android, din același cod, cu aceeași versiune și același număr de build. O funcție nouă sau o reparație se face pe ambele în aceeași modificare. Ce nu se poate face la fel (iCloud) se declară în `constants/platformFeatures.ts`, cu alternativa; restul codului întreabă `FEATURES`, nu `Platform.OS`. Păzit de `scripts/platform-parity-audit.js`.
- **Stack:** React Native + Expo (TypeScript). Comenzi Expo (`npm start` = `expo start --clear`), niciodată `react-native start`.
- **Local-first:** SQLite pe device e sursa de adevăr; fișiere în `expo-file-system`. Fără login/cont propriu.
  - Backup: ZIP manual + iCloud Drive pe iOS / Google Drive pe Android (`cloudSync.ts` peste `cloudStorage.ts`). Partajare: live prin CloudKit între iPhone-uri, pachet ZIP (`services/entityPackage*.ts`) între orice telefoane.
  - Singura componentă server: `ai-proxy/` (proxy AI pe Danube Rapids; cheia Mistral stă acolo, nu în bundle). Nu adăuga alt backend fără decizie explicită în `../PLAN.md`.
- **Plan first:** La orice task cu 3+ pași sau mai multe fișiere: citește, listează fișierele, prezintă planul, implementează.
- **Done = dovedit:** UI → văzut în simulatorul iOS (XcodeBuildMCP) și pe un emulator / telefon Android. Logică → teste / audit scripts.
- **Repo PUBLIC** (`tudorAbrudan/Dosar`, GitHub Pages din `docs/`): nu pune în repo chei, date personale sau note interne. `../PLAN.md` și `../docs/` sunt în afara repo-ului intenționat.
