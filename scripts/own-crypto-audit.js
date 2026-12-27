#!/usr/bin/env node
/**
 * own-crypto-audit.js
 *
 * Codul nostru criptează doar cu ce oferă telefonul, fără biblioteci de criptare din npm.
 *
 * Criptarea stă în `modules/device-crypto`: CryptoKit și CommonCrypto pe iOS, `javax.crypto` pe Android.
 *
 * Origine: publicarea 3.20.1 (2026-12-27). AES venea din `@noble/ciphers`, ceea ce contează la
 * declarația de criptare către Apple.
 *
 * NU acoperă bibliotecile native: pe iOS, Google ML Kit (citirea textului) aduce BoringSSL în
 * aplicație. Un audit verde nu înseamnă că aplicația nu conține deloc criptare.
 *
 * Flag: un pachet de criptare în `dependencies` din package.json, sau importat în codul aplicației.
 *
 * Rulare: node scripts/own-crypto-audit.js [--strict] [--json]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const APP = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components', 'hooks', 'modules', 'services', 'utils'];
const SKIP_DIRS = new Set(['node_modules', 'build', 'Pods', '.gradle']);

const CRYPTO_PACKAGES = [
  /^@noble\//,
  /^@stablelib\//,
  /^crypto-js$/,
  /^crypto-browserify$/,
  /^node-forge$/,
  /^sjcl$/,
  /^tweetnacl/,
  /^libsodium/,
  /^aes-js$/,
  /^openpgp$/,
  /^react-native-(quick-crypto|aes|sodium|libsodium|simple-crypto|crypto)/,
  /sqlcipher/,
];

const isCryptoPackage = name => CRYPTO_PACKAGES.some(re => re.test(name));

function packageName(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function* sourceFiles(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* sourceFiles(full);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      yield full;
    }
  }
}

const findings = [];

const { dependencies = {} } = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
for (const name of Object.keys(dependencies)) {
  if (isCryptoPackage(name)) findings.push({ file: 'package.json', line: 0, name });
}

const IMPORT = /(?:from\s+|import\s+|require\(\s*|import\(\s*)['"]([^'"]+)['"]/g;
for (const dir of SCAN_DIRS) {
  for (const file of sourceFiles(path.join(APP, dir))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(IMPORT)) {
      const name = packageName(match[1]);
      if (match[1].startsWith('.') || !isCryptoPackage(name)) continue;
      const line = text.slice(0, match.index).split('\n').length;
      findings.push({ file: path.relative(APP, file), line, name });
    }
  }
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ findings }, null, 2));
} else if (findings.length === 0) {
  console.log('✅ own-crypto-audit: codul nostru criptează doar cu ce oferă telefonul.');
} else {
  console.log(`❌ own-crypto-audit: ${findings.length} utilizări de criptare proprie:`);
  for (const f of findings) console.log(`   ${f.file}${f.line ? `:${f.line}` : ''}  ${f.name}`);
  console.log('   Folosește modules/device-crypto (seal, open, deriveKey).');
}

process.exit(findings.length > 0 && process.argv.includes('--strict') ? 1 : 0);
