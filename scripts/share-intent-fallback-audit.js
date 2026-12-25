#!/usr/bin/env node
/**
 * share-intent-fallback-audit.js
 *
 * iOS 27 livrează aplicației URL-ul extensiei de share ca `acte:///` (fără cheia
 * `dataUrl=` și fără `#media|#file`), deci doar `+native-intent.ts` / URL-ul din
 * expo-share-intent nu mai pornesc „Adaugă document" (regresie 2026-10-01). Root layout
 * trebuie să (1) ceară datele extensiei direct (`pullPendingShareIntent`) și (2) să
 * navigheze la ecranul de adăugare pe `hasShareIntent`, independent de URL.
 *
 * Verifică și App Group-ul din `ios/`: extensia lasă fișierele acolo, iar aplicația le poate
 * citi doar cu același grup. În 3.18.1 și 3.19.0 lista aplicației a ajuns goală (modificată
 * din Xcode între două arhivări, 2026-11-19), iar „Distribuie → Dosar" deschidea aplicația
 * fără fișier, fără nicio eroare. `ios/` e gitignored: dacă lipsește, pasul se sare.
 *
 *   node scripts/share-intent-fallback-audit.js [--strict]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const strict = process.argv.includes('--strict');
const layout = fs.readFileSync(path.resolve(__dirname, '../app/_layout.tsx'), 'utf8');
const problems = [];
if (!/pullPendingShareIntent\(\)/.test(layout)) {
  problems.push(
    'app/_layout.tsx nu apelează pullPendingShareIntent() la pornire / revenire în prim-plan.'
  );
}
if (!/hasShareIntent/.test(layout) || !/documente\/add/.test(layout)) {
  problems.push('app/_layout.tsx nu navighează la documente/add pe hasShareIntent.');
}
const appGroups = rel => {
  const file = path.resolve(__dirname, '../ios', rel);
  if (!fs.existsSync(file)) return null;
  const block = fs
    .readFileSync(file, 'utf8')
    .match(/application-groups<\/key>\s*<array>([\s\S]*?)<\/array>/);
  return [...(block?.[1] ?? '').matchAll(/<string>([^<]+)<\/string>/g)].map(m => m[1]);
};
const app = appGroups('Dosar/Dosar.entitlements');
const extension = appGroups('ShareExtension/ShareExtension.entitlements');
if (app && extension) {
  const missing = extension.filter(g => !app.includes(g));
  if (extension.length === 0 || missing.length > 0) {
    problems.push(
      `ios/Dosar/Dosar.entitlements nu are App Group-ul extensiei (${missing.join(', ') || 'niciunul'}): „Distribuie → Dosar" nu mai primește fișiere. Xcode → target Dosar → Signing & Capabilities → App Groups.`
    );
  }
}
if (problems.length === 0) {
  console.log('✓ share-intent-fallback-audit: OK');
  process.exit(0);
}
console.log('share-intent-fallback-audit:');
problems.forEach(p => console.log('  ✗ ' + p));
process.exit(strict ? 1 : 0);
