/* eslint-disable @typescript-eslint/no-var-requires */
import { deleteLocalUserFiles } from '@/services/localFilesWipe';

const mockTree = new Map<string, string[]>();
const mockDeleted: string[] = [];
jest.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    delete() {
      mockDeleted.push(this.uri.replace('file:///app/', ''));
    }
  }
  return { File: Entry, Directory: Entry };
});
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///app/Documents/',
  cacheDirectory: 'file:///app/Library/Caches/',
  readDirectoryAsync: async (dir: string) => {
    const entries = mockTree.get(dir);
    if (!entries) throw new Error('ENOENT');
    return entries;
  },
  getInfoAsync: async (uri: string) => ({ exists: true, isDirectory: !uri.includes('.') }),
  deleteAsync: async (uri: string) => {
    // Ca pe iOS: în `tmp/` verificarea dreptului de scriere eșuează mereu.
    if (uri.includes('/tmp/')) throw new Error('not writable');
    if (uri.endsWith('blocat.pdf')) throw new Error('în uz');
    mockDeleted.push(uri.replace('file:///app/', ''));
  },
}));

it('șterge toate copiile documentelor, dar nu baza, modelele AI și cache-urile de sistem', async () => {
  mockTree.set('file:///app/Documents/', ['SQLite', 'models', 'documents', 'scan_1.jpg']);
  mockTree.set('file:///app/Library/Caches/', [
    'acte_backup_2026-12-25.zip',
    'pachete',
    'Ana-Buletin.pdf',
    'blocat.pdf',
    'com.ax.documente',
    'CloudKit',
    'ExponentAsset-1.ttf',
    'last_crash.json',
  ]);
  mockTree.set('file:///app/tmp/', ['crop_1.jpg']);

  expect(await deleteLocalUserFiles()).toBe(1);
  expect(mockDeleted.sort()).toEqual(
    [
      'Documents/documents',
      'Documents/vehicles',
      'Documents/shared',
      'Documents/backups',
      'Documents/scan_1.jpg',
      'Library/Caches/acte_backup_2026-12-25.zip',
      'Library/Caches/pachete',
      'Library/Caches/Ana-Buletin.pdf',
      'tmp/crop_1.jpg',
    ].sort()
  );
});
