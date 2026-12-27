#!/usr/bin/env node
/**
 * platform-parity-audit.js
 *
 * Ține iOS și Android la același nivel: ce se adaugă sau se schimbă pe o platformă nu poate
 * lipsi tăcut de pe cealaltă. Diferențele permise stau în `constants/platformFeatures.ts`.
 *
 * Origine: pregătirea versiunii Android (2026-12-23). Fiecare regulă e o funcție care
 * mergea pe iOS și ar fi dispărut pe Android fără nicio eroare.
 *
 *   MODULE    modul nativ doar pe o platformă, sau cu funcții diferite în Swift și Kotlin
 *   ALERT     `Alert.alert` cu peste 3 butoane ori număr variabil: Android le aruncă
 *   MODAL     `<Modal>` fără `onRequestClose` (tasta Înapoi) sau cu `onDismiss` (doar iOS) fără `useModalDismissed`
 *   PICKER    selector / share de sistem în afara `services/pickers.ts` (declanșează blocarea)
 *   IOS-API   API care există doar pe iOS, într-un fișier fără ramură pentru Android
 *   BRANCH    ramură `Platform.OS === 'ios'` fără o explicație despre Android lângă ea
 *   TEXT      „App Store", „Face ID", „iPhone", „iCloud" scrise direct în interfață
 *
 * Rulare: node scripts/platform-parity-audit.js [--strict] [--json]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const APP = path.resolve(__dirname, '..');
const FEATURES_FILE = 'constants/platformFeatures.ts';

/** Module care nu pot exista pe cealaltă platformă → comutatorul din FEATURES care o spune. */
const SINGLE_PLATFORM_MODULES = {
  'expo-cloudkit-share': 'icloudSharing',
  'google-drive-auth': 'googleDrive',
};

/** Ecrane care se deschid doar cu FEATURES.icloudSharing. */
const ICLOUD_ONLY = [/^components\/sharing\//];

/** Texte legale: descriu ambele platforme în același document. */
const TEXT_EXEMPT = [
  ...ICLOUD_ONLY,
  /legalTexts\.ts$/,
  /^app\/partajare\.tsx$/,
  /^components\/settings\/SharingBetaSection\.tsx$/,
];

const IOS_ONLY_API = /\bAlert\.prompt\b|\bActionSheetIOS\b|\bmaximumZoomScale\b|['"`]itms-apps:|['"`]App-Prefs:/;
const PICKER_CALL =
  /\b(launchImageLibraryAsync|requestMediaLibraryPermissionsAsync|getDocumentAsync)\s*\(|\bSharing\.shareAsync\s*\(|\bShare\.share\s*\(/;
const IOS_WORDING = /App Store|Face ID|Touch ID|iPhone|Apple ID/;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

function auditModules() {
  const out = [];
  const root = path.join(APP, 'modules');
  const features = fs.readFileSync(path.join(APP, FEATURES_FILE), 'utf8');
  const names = (dir, ext) => {
    const src = [];
    (function read(d) {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) {
          if (e.name !== 'build') read(p);
        } else if (e.name.endsWith(ext)) src.push(fs.readFileSync(p, 'utf8'));
      }
    })(dir);
    const all = src.join('\n');
    return [...all.matchAll(/\b(?:Async)?Function\("(\w+)"\)|\bName\("(\w+)"\)/g)]
      .map(m => m[1] ?? `modul:${m[2]}`)
      .sort();
  };
  for (const mod of fs.readdirSync(root)) {
    const cfgPath = path.join(root, mod, 'expo-module.config.json');
    if (!fs.existsSync(cfgPath)) continue;
    const file = `modules/${mod}/expo-module.config.json`;
    const { platforms = [] } = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const flag = SINGLE_PLATFORM_MODULES[mod];
    if (flag) {
      if (!features.includes(`${flag}:`)) {
        out.push({ rule: 'MODULE', file, line: 0, msg: `FEATURES.${flag} lipsește din ${FEATURES_FILE}` });
      }
      continue;
    }
    if (!platforms.includes('ios') || !platforms.includes('android')) {
      out.push({ rule: 'MODULE', file, line: 0, msg: `există doar pe ${platforms.join(', ')}` });
      continue;
    }
    const swift = names(path.join(root, mod, 'ios'), '.swift');
    const kotlin = names(path.join(root, mod, 'android'), '.kt');
    if (swift.join() !== kotlin.join()) {
      const diff = [
        ...swift.filter(n => !kotlin.includes(n)).map(n => `${n} lipsește în Kotlin`),
        ...kotlin.filter(n => !swift.includes(n)).map(n => `${n} lipsește în Swift`),
      ];
      out.push({ rule: 'MODULE', file, line: 0, msg: diff.join('; ') });
    }
  }
  return out;
}

function auditSource(file, source) {
  const out = [];
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const lines = source.split('\n');
  const lineOf = n => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const add = (rule, line, msg) => out.push({ rule, file, line, msg });
  const icloudOnly = ICLOUD_ONLY.some(re => re.test(file));
  // „iCloud” e în regulă doar lângă varianta pentru Google Drive din același fișier.
  const namesDrive = /FEATURES\.googleDrive|CLOUD_NAME/.test(source);
  const handlesAndroid = /FEATURES\.|Platform\.OS === 'android'/.test(source);

  (function visit(n) {
    if (ts.isCallExpression(n) && n.expression.getText() === 'Alert.alert') {
      const buttons = n.arguments[2];
      if (buttons && ts.isArrayLiteralExpression(buttons)) {
        const variable = buttons.elements.some(ts.isSpreadElement);
        if (buttons.elements.length > 3 || variable) {
          add('ALERT', lineOf(n), 'peste 3 butoane sau număr variabil → showActionMenu()');
        }
      }
    }
    if (
      (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) &&
      n.tagName.getText() === 'Modal'
    ) {
      const attrs = n.attributes.properties.map(p => p.name && p.name.getText());
      if (!attrs.includes('onRequestClose')) {
        add('MODAL', lineOf(n), 'fără onRequestClose: tasta Înapoi nu face nimic pe Android');
      }
      if (attrs.includes('onDismiss') && !icloudOnly && !/useModalDismissed\(/.test(source)) {
        add('MODAL', lineOf(n), 'onDismiss nu se apelează pe Android → useModalDismissed()');
      }
    }
    if (ts.isJsxText(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      const uiFile = /^(app|components)\//.test(file) && !TEXT_EXEMPT.some(re => re.test(file));
      // Un literal care numește și Android descrie intenționat ambele platforme.
      const iosWord = IOS_WORDING.test(n.text) || (/iCloud/.test(n.text) && !namesDrive);
      if (uiFile && iosWord && !/Android/.test(n.text)) {
        const compared = ts.isBinaryExpression(n.parent) || ts.isImportDeclaration(n.parent);
        if (!compared) add('TEXT', lineOf(n), `„${n.text.trim().slice(0, 60)}" → ${FEATURES_FILE}`);
      }
    }
    ts.forEachChild(n, visit);
  })(sf);

  lines.forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    if (PICKER_CALL.test(line) && file !== 'services/pickers.ts') {
      add('PICKER', i + 1, 'folosește services/pickers.ts');
    }
    if (IOS_ONLY_API.test(line) && !handlesAndroid && !icloudOnly) {
      add('IOS-API', i + 1, `${line.match(IOS_ONLY_API)[0]} nu există pe Android`);
    }
    if (/Platform\.OS\s*[!=]==\s*'ios'/.test(line) && !/\?/.test(line) && file !== FEATURES_FILE && !icloudOnly) {
      const near = lines.slice(Math.max(0, i - 8), i + 9).join('\n');
      if (!/Android/i.test(near)) {
        add('BRANCH', i + 1, 'ramură doar pentru iOS: scrie lângă ea ce se întâmplă pe Android');
      }
    }
  });
  return out;
}

function audit() {
  const out = auditModules();
  for (const dir of ['app', 'components', 'hooks', 'services']) {
    for (const p of walk(path.join(APP, dir))) {
      const rel = path.relative(APP, p);
      out.push(...auditSource(rel, fs.readFileSync(p, 'utf8')));
    }
  }
  return out;
}

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  const found = audit();
  if (args.has('--json')) console.log(JSON.stringify(found, null, 2));
  else if (found.length === 0) console.log('✓ iOS și Android au aceleași funcții.');
  else {
    console.log(`✗ ${found.length} diferențe nedeclarate între iOS și Android:\n`);
    for (const v of found) console.log(`  [${v.rule}] ${v.file}${v.line ? `:${v.line}` : ''} — ${v.msg}`);
  }
  if (args.has('--strict') && found.length > 0) process.exit(1);
}

module.exports = { audit, auditSource };
