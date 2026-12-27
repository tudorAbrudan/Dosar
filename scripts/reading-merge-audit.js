#!/usr/bin/env node
/**
 * Audit script — valorile citite (OCR / AI) puse în formular peste sau sub cele existente, fără să se
 * vadă diferența.
 *
 * Origine 2026-12-27: `edit.tsx` făcea `setMetadata(prev => ({ ...extracted.metadata, ...prev }))` după
 * „Trimite documentul la AI". AI-ul citise corect seria de șasiu și anul, dar în fișă rămâneau cele vechi,
 * greșite, fără niciun mesaj. În sens invers, `{ ...prev, ...extracted.metadata }` șterge ce a scris omul.
 *
 * Regula: în ecranele din `app/` și `components/`, o citire ajunge în formular doar prin `applyReading` /
 * `takeRead` din `services/fieldReview.ts`. Flag: `setMetadata(prev => ({ ... }))` cu două sau mai multe
 * răspândiri (`...`); modificarea unei singure chei (`{ ...prev, [key]: value }`) e în regulă.
 *
 * Utilizare:
 *   node scripts/reading-merge-audit.js          # warning-only
 *   node scripts/reading-merge-audit.js --strict # exit 1 la violări
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const STRICT = process.argv.includes('--strict');
const MERGE_RE = /setMetadata\(\s*(\w+)\s*=>\s*([\s\S]{0,300}?)\)\s*;/g;

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const violations = [];
for (const file of ['app', 'components'].flatMap(dir => listFiles(path.join(ROOT, dir)))) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(MERGE_RE)) {
    if ((match[2].match(/\.\.\./g) ?? []).length < 2) continue;
    const line = source.slice(0, match.index).split('\n').length;
    violations.push(`${path.relative(ROOT, file)}:${line}`);
  }
}

if (violations.length === 0) {
  console.log('✓ Citirile OCR/AI ajung în formular doar prin services/fieldReview.ts.');
  process.exit(0);
}
console.error('❌ Valori citite îmbinate direct cu cele din formular (folosește applyReading / takeRead):');
violations.forEach(v => console.error(`   ${v}`));
process.exit(STRICT ? 1 : 0);
