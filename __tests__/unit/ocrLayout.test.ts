import type { TextBlock } from '@react-native-ml-kit/text-recognition';
import { reconstructLayout } from '@/services/ocrLayout';

/** Rânduri de cuvinte [text, x, y] pe o pagină dreaptă, rotite apoi cu `degrees`, ca într-o poză. */
function photo(words: [string, number, number][], degrees: number): TextBlock[] {
  const a = (degrees * Math.PI) / 180;
  const turn = (x: number, y: number) => ({
    x: x * Math.cos(a) - y * Math.sin(a),
    y: x * Math.sin(a) + y * Math.cos(a),
  });
  return words.map(([text, x, y]) => {
    const w = text.length * 12;
    const cornerPoints = [turn(x, y), turn(x + w, y), turn(x + w, y + 24), turn(x, y + 24)];
    const xs = cornerPoints.map(p => p.x);
    const ys = cornerPoints.map(p => p.y);
    const item = {
      text,
      cornerPoints,
      frame: {
        left: Math.min(...xs),
        top: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      },
    };
    return { ...item, lines: [{ ...item, elements: [item] }] };
  }) as unknown as TextBlock[];
}

const TALON: [string, number, number][] = [
  ['A', 0, 0],
  ['CJ-10-ABC', 40, 0],
  ['B', 520, 0],
  ['28.02.2019', 560, 0],
  ['H', 900, 0],
  ['J', 0, 30],
  ['AUTOTURISM', 40, 30],
  ['M1', 180, 30],
  ['I', 520, 30],
  ['18.12.2025', 560, 30],
  ['I.1', 900, 30],
  ['19.12.2025', 950, 30],
  ['D.1', 0, 60],
  ['VOLKSWAGEN', 50, 60],
  ['F.1', 520, 60],
  ['1875', 570, 60],
  ['G', 900, 60],
  ['1490', 930, 60],
];
const ROWS = [
  'A CJ-10-ABC\tB 28.02.2019\tH',
  'J AUTOTURISM M1\tI 18.12.2025\tI.1 19.12.2025',
  'D.1 VOLKSWAGEN\tF.1 1875\tG 1490',
];

describe('textul așezat pe rânduri', () => {
  // La 3°, capătul din dreapta coboară cu două rânduri față de început.
  it.each([0, 1.5, -1.5, 3, -3, 90, 178, -178])('poză înclinată cu %d°', degrees => {
    expect(reconstructLayout(photo(TALON, degrees)).split('\n')).toEqual(ROWS);
  });

  it('fără colțuri (doar chenare): ca înainte', () => {
    const blocks = photo(TALON, 0).map(b => ({
      ...b,
      lines: b.lines.map(l => ({
        ...l,
        cornerPoints: undefined,
        elements: l.elements.map(e => ({ ...e, cornerPoints: undefined })),
      })),
    })) as unknown as TextBlock[];
    expect(reconstructLayout(blocks).split('\n')).toEqual(ROWS);
  });

  it('fără text: șir gol', () => expect(reconstructLayout([])).toBe(''));
});
