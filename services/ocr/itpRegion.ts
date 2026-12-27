/**
 * Unde e tabelul „INSPECȚII TEHNICE PERIODICE" pe poza unui talon, după titlul lui citit de OCR.
 *
 * Data ultimei inspecții e scrisă de mână, pe trei rânduri de câte 5 mm, lângă o hologramă. Pe poza
 * întreagă AI-ul nu o poate citi; pe tabelul decupat și mărit, da. În plus, așa nu pleacă de pe telefon
 * numele și adresa proprietarului.
 */
import type { TextBlock } from '@react-native-ml-kit/text-recognition';
import { foldDiacritics } from './text';

export interface Region {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/** Proporțiile tabelului față de lățimea titlului lui, cu loc pentru o poză ușor înclinată. */
const SIDE = 0.8;
const ABOVE = 0.25;
const BELOW = 2.9;

export function itpTableRegion(
  blocks: TextBlock[],
  image: { width: number; height: number }
): Region | null {
  const title = blocks
    .flatMap(block => block.lines)
    .find(line => /nspec\S{0,5}\s*tehnice\s*period/i.test(foldDiacritics(line.text)))?.frame;
  if (!title || title.width < title.height) return null;

  const left = Math.max(0, title.left - SIDE * title.width);
  const top = Math.max(0, title.top - ABOVE * title.width);
  const right = Math.min(image.width, title.left + (1 + SIDE) * title.width);
  const bottom = Math.min(image.height, title.top + BELOW * title.width);
  // Titlu chiar pe marginea de jos: tabelul nu e în poză.
  if (bottom - top < title.width) return null;
  return {
    originX: Math.floor(left),
    originY: Math.floor(top),
    width: Math.floor(right - left),
    height: Math.floor(bottom - top),
  };
}
