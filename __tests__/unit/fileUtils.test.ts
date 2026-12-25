/**
 * Unit tests pentru fileUtils — conversii path-uri fișiere.
 * FileSystem.documentDirectory este mockat la 'file:///test/Documents/'
 */

import { safeImportPath, toFileUri, toRelativePath } from '@/services/fileUtils';

const DOC_DIR = 'file:///test/Documents/';

describe('toFileUri', () => {
  it('returnează string gol pentru input gol', () => {
    expect(toFileUri('')).toBe('');
  });

  it('lasă URI file:// neschimbat', () => {
    const uri = 'file:///test/Documents/doc.jpg';
    expect(toFileUri(uri)).toBe(uri);
  });

  it('adaugă prefix file:// la path absolut', () => {
    expect(toFileUri('/var/mobile/Documents/doc.jpg')).toBe('file:///var/mobile/Documents/doc.jpg');
  });

  it('convertește path relativ la URI complet', () => {
    expect(toFileUri('documents/doc_123.jpg')).toBe(`${DOC_DIR}documents/doc_123.jpg`);
  });

  it('convertește path relativ fără subdirector', () => {
    expect(toFileUri('backup.zip')).toBe(`${DOC_DIR}backup.zip`);
  });
});

describe('toRelativePath', () => {
  it('returnează string gol pentru input gol', () => {
    expect(toRelativePath('')).toBe('');
  });

  it('lasă path deja relativ neschimbat', () => {
    expect(toRelativePath('documents/doc_123.jpg')).toBe('documents/doc_123.jpg');
  });

  it('convertește URI file:// la path relativ', () => {
    const absolute = `${DOC_DIR}documents/doc_123.jpg`;
    expect(toRelativePath(absolute)).toBe('documents/doc_123.jpg');
  });

  it('convertește path absolut (fără file://) la path relativ', () => {
    const absPath = '/test/Documents/documents/doc_123.jpg';
    expect(toRelativePath(absPath)).toBe('documents/doc_123.jpg');
  });

  it('returnează path-ul original dacă nu se poate converti (path extern)', () => {
    const external = 'file:///external/path/doc.jpg';
    expect(toRelativePath(external)).toBe(external);
  });

  it('convertește și path-uri de backup', () => {
    const absolute = `${DOC_DIR}acte_backup_2024-01-01.zip`;
    expect(toRelativePath(absolute)).toBe('acte_backup_2024-01-01.zip');
  });
});

describe('safeImportPath', () => {
  it.each(['documents/doc_1.jpg', 'vehicles/v1.jpg', 'shared/entity_vehicle_v1/d_file_main.pdf'])(
    'acceptă %s',
    p => expect(safeImportPath(p)).toBe(p)
  );

  it('traduce calea absolută din backup-urile vechi (alt container iOS)', () => {
    expect(
      safeImportPath('/var/mobile/Containers/Data/Application/AB-12/Documents/documents/doc_1.jpg')
    ).toBe('documents/doc_1.jpg');
  });

  it.each([
    '/var/mobile/X/Documents/SQLite/documente.db',
    '../Library/Preferences/x.plist',
    'documents/../../x',
    'documents/..',
    'SQLite/documente.db',
    'sqlite/documente.db-wal',
    'models/m.gguf',
    '/etc/passwd',
    'file:///data/user/0/alt/x.jpg',
    'documents/%2e%2e/%2e%2e/x',
    'documents\\..\\x',
    'documents//x',
    '.ascuns/x',
    '',
    null,
    42,
  ])('refuză %p', p => expect(safeImportPath(p)).toBeNull());
});
