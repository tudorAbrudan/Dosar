# Lessons Index

Cronologic, descrescător. Front-matter pe fiecare fișier: `date`, `tags`, `trigger`.

| Data | Subiect | Tags |
|---|---|---|
| 2026-12-30 | [Un extractor mai bun nu repară fișele deja salvate](2026-12-30-old-readings-in-handoff.md) | ocr, rca, handoff, identity, permis, regression |
| 2026-12-28 | [O expirare anterioară emiterii e citită greșit](2026-12-28-expiry-before-issue.md) | ocr, ai, dates, custom-types, regression |
| 2026-12-28 | [Ecranul de vizualizare nu modifică documentul](2026-12-28-view-screen-no-editing.md) | ux, documents, view-screen, regression |
| 2026-12-27 | [Citit corect nu înseamnă ajuns corect în fișă](2026-12-27-readings-lost-in-form.md) | ocr, ai, talon, itp, form, classifier, prompt, regression |
| 2026-12-27 | [Compilează pe Android nu înseamnă că merge](2026-12-27-android-first-run.md) | android, keyboard, layout, modal, calendar, notifications, share-intent, testing, regression |
| 2026-12-25 | [„Nu mai e credit” era de fapt un model retras](2026-12-25-retired-ai-model.md) | ai, mistral, proxy, model, errors, byok, regression |
| 2026-12-25 | [Ce trece de teste, dar nu de telefon: blocare, zile, sume, ștergere](2026-12-25-lock-dates-amounts.md) | app-lock, modal, date, timezone, ocr, filesystem, android, testing |
| 2026-12-25 | [O copie rămasă în urmă nu e o editare; „nu pot citi” nu e „nu există”](2026-12-25-data-loss-review.md) | sharing, cloudkit, backup, restore, sqlite, transaction, data-loss, testing |
| 2026-12-24 | [Linkurile și fișierele primite din afară se pierd fără nicio eroare](2026-12-24-ios-links-and-app-group.md) | ios, scene-delegate, deep-link, share-extension, entitlements, regression |
| 2026-12-24 | [Ce merge doar pe iOS dispare tăcut pe Android](2026-12-24-ios-only-api-android.md) | react-native, android, ios, parity, alert, modal, native-module, regression |
| 2026-12-24 | [Ce e tipărit cu cod se citește după cod; AI-ul completează golurile](2026-12-24-printed-codes-before-ai.md) | ocr, ai, talon, rca, layout, vin, regression |
| 2026-10-25 | [`KeyboardAvoidingView` + offset ghicit = câmpul rămâne sub tastatură](2026-10-25-keyboard-avoiding-offset.md) | react-native, ios, keyboard, layout, ux, regression |
| 2026-10-15 | [Pull-ul propriei zone întoarce și propriile ștergeri](2026-10-15-own-zone-echo-deletions.md) | cloudkit, sharing, sync, echo, deletion, data-loss |
| 2026-10-14 | [Restaurarea păstrează ID-urile; registrele externe referă rândurile prin ID](2026-10-14-restore-keeps-ids.md) | backup, restore, cloudkit, sharing, ids, testing |
| 2026-10-14 | [Acțiunile din hook-uri întorc rezultatul; UI-ul nu citește starea după `await`](2026-10-14-hook-action-returns-result.md) | react, hooks, async, state, backup, regression |
| 2026-10-13 | [Gate-ul AI pe funcție; „local" se decide din ruta datelor](2026-10-13-ai-gate-per-function.md) | ai, privacy, gdpr, audit, regression |
| 2026-10-13 | [Hook-urile Claude Code citesc `tool_input`, nu rădăcina JSON-ului](2026-10-13-claude-hooks-tool-input.md) | claude-code, hooks, tooling, regression |
| 2026-07-30 | [Date primite din exterior: scrie pe toate căile pe care UI-ul citește](2026-07-30-shared-docs-legacy-column.md) | sqlite, sharing, cloudkit, junction-table, regression |
| 2026-07-30 | [`{succeeded, failed}` — `failed` nu se ignoră](2026-07-30-per-record-failures-swallowed.md) | cloudkit, error-handling, batch, diagnostics |
| 2026-07-13 | [`UIGraphicsImageRenderer` folosește scala ecranului, nu 1×](2026-07-13-uigraphics-renderer-scale.md) | ios, swift, native-module, exif, coreimage, crop |
| 2026-05-31 | [Cross-tab `router.push` → trimite `from` + `entityId`](2026-05-31-cross-tab-back-navigation.md) | react-native, expo-router, navigation, tabs, ux |
| 2026-04-22 | [iOS linker / pcm errors](2026-04-22-ios-linker-pcm.md) | ios, build, pods, xcode, linker |
| 2026-04-20 | [Checklist modificări fișiere mari](2026-04-20-checklist-fisiere-mari.md) | refactoring, large-files, ai-development |
| 2026-04-20 | [Image rerender alb după navigare](2026-04-20-image-rerender.md) | react-native, ios, navigation, image |
| 2026-05-11 | [Lecții consolidate (refresh la focus, enum din DB, PIN hashed, propagare schemă)](2026-05-11-consolidated-root-lessons.md) | expo, navigation, typescript, security, sqlite |
| 2026-04-20 | [`router.push` din Alert → ecran alb](2026-04-20-navigation-from-alert.md) | react-native, ios, navigation, alert |
| 2026-03-23 | [`expo prebuild` + deployment target](2026-03-23-expo-build-properties.md) | expo, prebuild, ios, podfile |
| 2026-03-15 | [Union types nu există la runtime](2026-03-15-union-types-runtime.md) | typescript, types, runtime |
| 2026-03-15 | [Hook async fără `error` state](2026-03-15-hook-error-state.md) | hooks, architecture, error-handling |
| 2026-03-15 | [Chei API ≠ `EXPO_PUBLIC_*`](2026-03-15-no-expo-public-secrets.md) | security, env, secrets, expo |
| 2026-03-15 | [SQLite: indexuri pe coloane filtrate](2026-03-15-sqlite-indexes.md) | sqlite, performance, indexes |
| 2026-03-15 | [Vizibilitate tipuri — sursă unică](2026-03-15-visibility-propagation.md) | architecture, hooks, document-types |

## Cum cauți

```bash
# după tag
grep -lE "^- " .claude/lessons/*.md | xargs grep -l "tags:.*ios"

# direct prin front-matter
grep -rh "^tags:" .claude/lessons/ | sort -u

# după trigger
grep -li "trigger:.*navigation" .claude/lessons/
```

## Convenția pentru o lecție nouă

1. Fișier nou `.claude/lessons/YYYY-MM-DD-<topic>.md` cu front-matter:
   ```yaml
   ---
   date: YYYY-MM-DD
   tags: [tag1, tag2, ...]
   trigger: una propoziție când se aplică
   ---
   ```
2. Conținut: **Problemă** → **Cauză** → **Regulă** → **Aplicabil**.
3. Adaugă rând nou în `INDEX.md` (tabelul de mai sus, cronologic descrescător).
