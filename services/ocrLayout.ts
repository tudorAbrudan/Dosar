import type { TextBlock } from '@react-native-ml-kit/text-recognition';

// ─── Tipuri interne ───────────────────────────────────────────────────────────

interface WordBox {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

// ─── Unghiul textului ─────────────────────────────────────────────────────────

type Corners = readonly { x: number; y: number }[];

function cornersOf(item: { cornerPoints?: Corners }): Corners | null {
  return item.cornerPoints?.length === 4 ? item.cornerPoints : null;
}

const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.hypot(b.x - a.x, b.y - a.y);

/**
 * Cu cât e rotit textul în poză (radiani), din mediana rândurilor lungi. La 1–2°, pe lățimea unui talon,
 * capătul rândului coboară cât înălțimea lui: fără corecție, valorile unui rând ajung lângă codurile
 * rândului vecin (masa în serviciu lângă F.1), iar textul ăsta îl citește și AI-ul.
 */
function textAngle(blocks: TextBlock[]): number {
  const lines = blocks
    .flatMap(block => block.lines)
    .map(line => cornersOf(line))
    .filter((c): c is Corners => !!c && distance(c[0], c[1]) >= 3 * distance(c[1], c[2]))
    .sort((a, b) => distance(b[0], b[1]) - distance(a[0], a[1]));
  if (lines.length === 0) return 0;
  const angle = (c: Corners) => Math.atan2(c[1].y - c[0].y, c[1].x - c[0].x);
  const longest = angle(lines[0]);
  // Diferențe față de rândul cel mai lung: unghiurile din jurul lui ±180° nu se pot media direct.
  const offsets = lines
    .map(c => {
      const d = angle(c) - longest;
      return Math.atan2(Math.sin(d), Math.cos(d));
    })
    .sort((a, b) => a - b);
  return longest + offsets[Math.floor(offsets.length / 2)];
}

// ─── Extragere cuvinte cu poziție ─────────────────────────────────────────────

type Positioned = {
  text: string;
  frame?: { left: number; top: number; width: number; height: number };
  cornerPoints?: Corners;
};

/** Caseta cuvântului în pagina îndreptată; fără colțuri, cea din poză. */
function toWordBox(item: Positioned, angle: number): WordBox | null {
  const text = item.text.trim();
  if (!text) return null;
  const c = cornersOf(item);
  if (!c) {
    const f = item.frame;
    return f ? { text, x: f.left, y: f.top, w: f.width, h: f.height } : null;
  }
  const cx = (c[0].x + c[1].x + c[2].x + c[3].x) / 4;
  const cy = (c[0].y + c[1].y + c[2].y + c[3].y) / 4;
  const w = distance(c[0], c[1]);
  const h = distance(c[1], c[2]);
  return {
    text,
    x: cx * Math.cos(angle) + cy * Math.sin(angle) - w / 2,
    y: cy * Math.cos(angle) - cx * Math.sin(angle) - h / 2,
    w,
    h,
  };
}

/**
 * Aplatizează toate elementele (cuvintele) din blocks în WordBox[].
 * Fallback la nivel de linie dacă elementele lipsesc (ex: unele build-uri Android).
 */
function flattenElements(blocks: TextBlock[]): WordBox[] {
  const angle = textAngle(blocks);
  return blocks
    .flatMap(block => block.lines)
    .flatMap(line => (line.elements.length > 0 ? line.elements : [line]) as Positioned[])
    .map(item => toWordBox(item, angle))
    .filter((word): word is WordBox => word !== null);
}

// ─── Grupare pe rânduri ───────────────────────────────────────────────────────

/**
 * Grupează cuvintele în rânduri bazat pe coordonata Y.
 * Toleranță = 50% din media înălțimilor rândului curent (robustă la fonturi variabile).
 */
function groupIntoRows(words: WordBox[]): WordBox[][] {
  if (words.length === 0) return [];

  const sorted = [...words].sort((a, b) => a.y - b.y);
  const rows: WordBox[][] = [];
  let currentRow: WordBox[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const word = sorted[i];
    const avgYCenter = currentRow.reduce((s, w) => s + (w.y + w.h / 2), 0) / currentRow.length;
    const avgH = currentRow.reduce((s, w) => s + w.h, 0) / currentRow.length;
    const tolerance = avgH * 0.5;
    const yCenterWord = word.y + word.h / 2;

    if (Math.abs(yCenterWord - avgYCenter) <= tolerance) {
      currentRow.push(word);
    } else {
      rows.push(currentRow);
      currentRow = [word];
    }
  }
  rows.push(currentRow);

  // Sortare pe X în interiorul fiecărui rând
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
  }

  return rows;
}

// ─── Detectare coloane ────────────────────────────────────────────────────────

const COLUMN_GAP_FACTOR = 1.5;

/**
 * Împarte un rând în coloane detectând gap-uri mari între cuvinte consecutive.
 * Gap > medie_lățime_cuvânt × 1.5 → separator de coloană.
 */
function detectColumns(row: WordBox[]): string[] {
  if (row.length <= 1) return row.map(w => w.text);

  const avgW = row.reduce((sum, w) => sum + w.w, 0) / row.length;
  const threshold = avgW * COLUMN_GAP_FACTOR;
  const columns: string[] = [];
  let current = row[0].text;

  for (let i = 1; i < row.length; i++) {
    const gap = row[i].x - (row[i - 1].x + row[i - 1].w);
    if (gap > threshold) {
      columns.push(current);
      current = row[i].text;
    } else {
      current += ' ' + row[i].text;
    }
  }
  columns.push(current);
  return columns;
}

// ─── Export principal ─────────────────────────────────────────────────────────

/**
 * Reconstruiește textul dintr-o imagine păstrând structura spațială.
 *
 * Dacă documentul are structură tabelară (≥40% din rânduri au 2+ coloane),
 * coloanele sunt separate cu "  |  ".
 * Altfel, cuvintele din același rând sunt reunite cu spații.
 *
 * Returnează string gol dacă blocks sunt goale sau fără frame-uri.
 */
export function reconstructLayout(blocks: TextBlock[]): string {
  const words = flattenElements(blocks);
  if (words.length === 0) return '';

  const rows = groupIntoRows(words);
  const columnCounts = rows.map(row => detectColumns(row).length);
  const maxCols = Math.max(...columnCounts);
  const multiColumnRows = columnCounts.filter(c => c >= 2).length;
  const isTabular = maxCols >= 2 && multiColumnRows >= rows.length * 0.4;

  return rows
    .map(row => {
      const cols = detectColumns(row);
      return isTabular && cols.length > 1 ? cols.join('\t') : cols.join(' ');
    })
    .join('\n');
}
