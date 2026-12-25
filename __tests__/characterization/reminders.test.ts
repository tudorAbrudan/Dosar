jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => {
    const { createTestDbInstance } = require('../helpers/testDb');
    return createTestDbInstance();
  },
}));

let db: typeof import('@/services/db').db;
let remindersService: typeof import('@/services/reminders');
let documentsService: typeof import('@/services/documents');

beforeAll(() => {
  jest.resetModules();
  jest.isolateModules(() => {
    db = require('@/services/db').db;
    remindersService = require('@/services/reminders');
    documentsService = require('@/services/documents');
  });
});

describe('reminders table schema', () => {
  it('exists with expected columns', async () => {
    const rows = await db.getAllAsync<{ name: string }>('PRAGMA table_info(reminders)');
    const cols = rows.map(r => r.name);
    expect(cols).toEqual(
      expect.arrayContaining([
        'id',
        'source_type',
        'document_id',
        'person_id',
        'vehicle_id',
        'property_id',
        'animal_id',
        'card_id',
        'label',
        'reminder_date',
        'calendar_event_id',
        'origin',
        'created_at',
        'dismissed_at',
      ])
    );
  });

  it('has index on reminder_date', async () => {
    const rows = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='reminders'"
    );
    expect(rows.map(r => r.name)).toEqual(
      expect.arrayContaining([
        'idx_reminders_date',
        'idx_reminders_source',
        'idx_reminders_document',
      ])
    );
  });
});

describe('listActiveReminders visibility', () => {
  beforeEach(async () => {
    await db.runAsync('DELETE FROM reminders');
    await db.runAsync('DELETE FROM medical_record');
    // Re-seed parent rows for FK
    await db.runAsync(
      `INSERT OR IGNORE INTO documents (id, type, created_at) VALUES ('doc-1', 'analize', '2026-01-01T00:00:00Z'), ('doc-2', 'rca', '2026-01-01T00:00:00Z')`
    );
    await db.runAsync(
      `INSERT OR IGNORE INTO persons (id, name, created_at) VALUES ('p-1', 'Tudor', '2026-01-01T00:00:00Z')`
    );
  });

  it('hides medical_ai reminders when no medical_record exists', async () => {
    await remindersService.createMedicalReminder({
      documentId: 'doc-1',
      personId: 'p-1',
      label: 'X',
      reminderDate: '2026-06-01',
    });
    await db.runAsync(
      `INSERT INTO reminders (id, source_type, document_id, label, reminder_date, origin, created_at)
       VALUES ('r-doc', 'document_expiry', 'doc-2', 'RCA', '2026-06-05', 'derived', '2026-01-01T00:00:00Z')`
    );

    const list = await remindersService.listActiveReminders();
    expect(list).toHaveLength(1);
    expect(list[0].source_type).toBe('document_expiry');
  });

  it('shows medical_ai reminders when medical_record exists', async () => {
    await db.runAsync(
      `INSERT INTO medical_record (id, person_id, name, encryption_key_ref, created_at, updated_at)
       VALUES ('mr-1', 'p-1', 'Tudor', 'key-ref-1', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
    );
    await remindersService.createMedicalReminder({
      documentId: 'doc-1',
      personId: 'p-1',
      label: 'X',
      reminderDate: '2026-06-01',
    });

    const list = await remindersService.listActiveReminders();
    expect(list).toHaveLength(1);
    expect(list[0].source_type).toBe('medical_ai');
  });

  it('filters out dismissed reminders', async () => {
    await db.runAsync(
      `INSERT INTO reminders (id, source_type, document_id, label, reminder_date, origin, created_at, dismissed_at)
       VALUES ('r-1', 'document_expiry', 'doc-1', 'X', '2026-06-01', 'derived', '2026-01-01T00:00:00Z', '2026-05-01T00:00:00Z')`
    );
    const list = await remindersService.listActiveReminders();
    expect(list).toHaveLength(0);
  });

  it('sorts by reminder_date ascending', async () => {
    await db.runAsync(
      `INSERT INTO reminders (id, source_type, document_id, label, reminder_date, origin, created_at)
       VALUES ('a', 'document_expiry', 'doc-1', 'Later', '2026-08-01', 'derived', '2026-01-01T00:00:00Z'),
              ('b', 'document_expiry', 'doc-2', 'Earlier', '2026-06-01', 'derived', '2026-01-01T00:00:00Z')`
    );
    const list = await remindersService.listActiveReminders();
    expect(list.map(r => r.id)).toEqual(['b', 'a']);
  });
});

describe('dismissReminder', () => {
  beforeEach(async () => {
    await db.runAsync('DELETE FROM reminders');
    await db.runAsync('DELETE FROM medical_record');
    await db.runAsync(
      `INSERT OR IGNORE INTO documents (id, type, created_at) VALUES ('doc-1', 'analize', '2026-01-01T00:00:00Z')`
    );
    await db.runAsync(
      `INSERT OR IGNORE INTO persons (id, name, created_at) VALUES ('p-1', 'Tudor', '2026-01-01T00:00:00Z')`
    );
  });

  it('sets dismissed_at and keeps the row', async () => {
    await db.runAsync(
      `INSERT INTO medical_record (id, person_id, name, encryption_key_ref, created_at, updated_at)
       VALUES ('mr-1', 'p-1', 'Tudor', 'key-ref-1', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
    );
    const r = await remindersService.createMedicalReminder({
      documentId: 'doc-1',
      personId: 'p-1',
      label: 'X',
      reminderDate: '2026-06-01',
    });

    await remindersService.dismissReminder(r.id);

    const all = await db.getAllAsync<{ dismissed_at: string | null }>(
      'SELECT dismissed_at FROM reminders WHERE id = ?',
      [r.id]
    );
    expect(all).toHaveLength(1);
    expect(all[0].dismissed_at).not.toBeNull();

    const list = await remindersService.listActiveReminders();
    expect(list).toHaveLength(0);
  });
});

describe('createMedicalReminder + getRemindersForDocument', () => {
  beforeEach(async () => {
    await db.runAsync('DELETE FROM reminders');
    // Seed parent rows required by FK constraints on reminders.document_id
    await db.runAsync(
      `INSERT OR IGNORE INTO documents (id, type, created_at) VALUES ('doc-1', 'other', '2026-01-01T00:00:00.000Z')`
    );
    await db.runAsync(
      `INSERT OR IGNORE INTO persons (id, name, created_at) VALUES ('person-1', 'Test Person', '2026-01-01T00:00:00.000Z')`
    );
  });

  it('creates a medical_ai reminder and reads it back', async () => {
    const created = await remindersService.createMedicalReminder({
      documentId: 'doc-1',
      personId: 'person-1',
      label: 'Control cardiolog',
      reminderDate: '2026-06-15',
      calendarEventId: 'cal-evt-1',
    });

    expect(created.source_type).toBe('medical_ai');
    expect(created.origin).toBe('ai');
    expect(created.calendar_event_id).toBe('cal-evt-1');
    expect(created.dismissed_at).toBeNull();

    const list = await remindersService.getRemindersForDocument('doc-1');
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(created.id);
  });
});

describe('syncDocumentExpiryReminder', () => {
  beforeEach(async () => {
    await db.runAsync('DELETE FROM reminders');
    await db.runAsync('DELETE FROM medical_record');
    await db.runAsync(
      `INSERT OR IGNORE INTO documents (id, type, created_at) VALUES ('doc-1', 'rca', '2026-01-01T00:00:00Z')`
    );
    await db.runAsync(
      `INSERT OR IGNORE INTO persons (id, name, created_at) VALUES ('p-1', 'Tudor', '2026-01-01T00:00:00Z')`
    );
    await db.runAsync(
      `INSERT OR IGNORE INTO vehicles (id, name, created_at) VALUES ('v-1', 'Mașina', '2026-01-01T00:00:00Z')`
    );
  });

  it('inserts a new derived reminder if none exists', async () => {
    const doc = {
      id: 'doc-1',
      type: 'rca',
      expiry_date: '2026-09-10',
      vehicle_id: 'v-1',
      created_at: '2026-01-01T00:00:00Z',
    } as any;
    await remindersService.syncDocumentExpiryReminder(doc);

    const all = await db.getAllAsync<any>('SELECT * FROM reminders WHERE document_id = ?', [
      'doc-1',
    ]);
    expect(all).toHaveLength(1);
    expect(all[0].source_type).toBe('document_expiry');
    expect(all[0].origin).toBe('derived');
    expect(all[0].reminder_date).toBe('2026-09-10');
    expect(all[0].vehicle_id).toBe('v-1');
    expect(all[0].calendar_event_id).toBeNull();
  });

  it('updates existing derived reminder if date changes', async () => {
    const doc = {
      id: 'doc-1',
      type: 'rca',
      expiry_date: '2026-09-10',
      vehicle_id: 'v-1',
      created_at: '2026-01-01T00:00:00Z',
    } as any;
    await remindersService.syncDocumentExpiryReminder(doc);
    doc.expiry_date = '2026-12-31';
    await remindersService.syncDocumentExpiryReminder(doc);

    const all = await db.getAllAsync<any>('SELECT * FROM reminders WHERE document_id = ?', [
      'doc-1',
    ]);
    expect(all).toHaveLength(1);
    expect(all[0].reminder_date).toBe('2026-12-31');
  });

  it('does NOT touch medical_ai reminders on the same document', async () => {
    // need medical_record for createMedicalReminder visibility, but here we test direct DB query
    await db.runAsync(
      `INSERT INTO medical_record (id, person_id, name, encryption_key_ref, created_at, updated_at)
       VALUES ('mr-1', 'p-1', 'Tudor', 'key', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
    );
    await remindersService.createMedicalReminder({
      documentId: 'doc-1',
      personId: 'p-1',
      label: 'Control',
      reminderDate: '2026-07-01',
    });
    const doc = {
      id: 'doc-1',
      type: 'analize',
      expiry_date: '2026-09-10',
      person_id: 'p-1',
      created_at: '2026-01-01T00:00:00Z',
    } as any;
    await remindersService.syncDocumentExpiryReminder(doc);

    const all = await db.getAllAsync<any>(
      'SELECT * FROM reminders WHERE document_id = ? ORDER BY source_type',
      ['doc-1']
    );
    expect(all).toHaveLength(2);
    expect(all.map((r: any) => r.source_type).sort()).toEqual(['document_expiry', 'medical_ai']);
  });
});

describe('removeDocumentExpiryReminder', () => {
  beforeEach(async () => {
    await db.runAsync('DELETE FROM reminders');
    await db.runAsync('DELETE FROM medical_record');
    await db.runAsync(
      `INSERT OR IGNORE INTO documents (id, type, created_at) VALUES ('doc-1', 'analize', '2026-01-01T00:00:00Z')`
    );
    await db.runAsync(
      `INSERT OR IGNORE INTO persons (id, name, created_at) VALUES ('p-1', 'Tudor', '2026-01-01T00:00:00Z')`
    );
  });

  it('deletes only the derived row, not medical_ai', async () => {
    await db.runAsync(
      `INSERT INTO medical_record (id, person_id, name, encryption_key_ref, created_at, updated_at)
       VALUES ('mr-1', 'p-1', 'Tudor', 'key', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
    );
    await remindersService.createMedicalReminder({
      documentId: 'doc-1',
      personId: 'p-1',
      label: 'Control',
      reminderDate: '2026-07-01',
    });
    const doc = {
      id: 'doc-1',
      type: 'analize',
      expiry_date: '2026-09-10',
      person_id: 'p-1',
      created_at: '2026-01-01T00:00:00Z',
    } as any;
    await remindersService.syncDocumentExpiryReminder(doc);

    await remindersService.removeDocumentExpiryReminder('doc-1');

    const all = await db.getAllAsync<any>('SELECT * FROM reminders WHERE document_id = ?', [
      'doc-1',
    ]);
    expect(all).toHaveLength(1);
    expect(all[0].source_type).toBe('medical_ai');
  });
});

describe('deleteRemindersByDocument', () => {
  beforeEach(async () => {
    await db.runAsync('DELETE FROM reminders');
    await db.runAsync('DELETE FROM medical_record');
    await db.runAsync(
      `INSERT OR IGNORE INTO documents (id, type, created_at) VALUES ('doc-1', 'analize', '2026-01-01T00:00:00Z')`
    );
    await db.runAsync(
      `INSERT OR IGNORE INTO persons (id, name, created_at) VALUES ('p-1', 'Tudor', '2026-01-01T00:00:00Z')`
    );
  });

  it('deletes all reminders for a document including medical_ai and derived expiry', async () => {
    await db.runAsync(
      `INSERT INTO medical_record (id, person_id, name, encryption_key_ref, created_at, updated_at)
       VALUES ('mr-1', 'p-1', 'Tudor', 'key-ref-1', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
    );
    // Seed medical_ai reminder
    await remindersService.createMedicalReminder({
      documentId: 'doc-1',
      personId: 'p-1',
      label: 'Control analize',
      reminderDate: '2026-07-01',
    });
    // Seed derived expiry reminder via syncDocumentExpiryReminder
    const doc = {
      id: 'doc-1',
      type: 'analize',
      expiry_date: '2026-09-10',
      person_id: 'p-1',
      created_at: '2026-01-01T00:00:00Z',
    } as any;
    await remindersService.syncDocumentExpiryReminder(doc);

    // Verify 2 rows before delete
    const before = await db.getAllAsync<any>('SELECT * FROM reminders WHERE document_id = ?', [
      'doc-1',
    ]);
    expect(before).toHaveLength(2);

    await remindersService.deleteRemindersByDocument('doc-1');

    const after = await db.getAllAsync<any>('SELECT * FROM reminders WHERE document_id = ?', [
      'doc-1',
    ]);
    expect(after).toHaveLength(0);
  });
});

describe('documents.ts ↔ reminders sync', () => {
  beforeEach(async () => {
    await db.runAsync('DELETE FROM reminders');
    await db.runAsync('DELETE FROM documents');
    await db.runAsync('DELETE FROM medical_record');
    await db.runAsync(
      `INSERT OR IGNORE INTO persons (id, name, created_at) VALUES ('p-1', 'Tudor', '2026-01-01T00:00:00Z')`
    );
    await db.runAsync(
      `INSERT OR IGNORE INTO vehicles (id, name, created_at) VALUES ('v-1', 'Mașina', '2026-01-01T00:00:00Z')`
    );
  });

  it('creates a derived reminder when a document with expiry_date is created', async () => {
    const doc = await documentsService.createDocument({
      type: 'rca' as any,
      expiry_date: '2026-09-10',
      vehicle_id: 'v-1',
    });
    const all = await db.getAllAsync<any>(
      `SELECT * FROM reminders WHERE document_id = ? AND source_type = 'document_expiry'`,
      [doc.id]
    );
    expect(all).toHaveLength(1);
    expect(all[0].reminder_date).toBe('2026-09-10');
  });

  it('does NOT create a derived reminder for a document without expiry_date', async () => {
    const doc = await documentsService.createDocument({
      type: 'altul' as any,
      note: 'Nimic',
    });
    const all = await db.getAllAsync<any>(`SELECT * FROM reminders WHERE document_id = ?`, [
      doc.id,
    ]);
    expect(all).toHaveLength(0);
  });

  it('updates derived reminder when expiry_date changes', async () => {
    const doc = await documentsService.createDocument({
      type: 'rca' as any,
      expiry_date: '2026-09-10',
      vehicle_id: 'v-1',
    });
    await documentsService.updateDocument(doc.id, {
      type: 'rca' as any,
      expiry_date: '2026-12-31',
    });
    const all = await db.getAllAsync<any>(`SELECT * FROM reminders WHERE document_id = ?`, [
      doc.id,
    ]);
    expect(all).toHaveLength(1);
    expect(all[0].reminder_date).toBe('2026-12-31');
  });

  it('removes derived reminder when expiry_date is cleared', async () => {
    const doc = await documentsService.createDocument({
      type: 'rca' as any,
      expiry_date: '2026-09-10',
      vehicle_id: 'v-1',
    });
    await documentsService.updateDocument(doc.id, { type: 'rca' as any, expiry_date: undefined });
    const all = await db.getAllAsync<any>(`SELECT * FROM reminders WHERE document_id = ?`, [
      doc.id,
    ]);
    expect(all).toHaveLength(0);
  });

  it('cascades delete to all reminders when document is deleted', async () => {
    await db.runAsync(
      `INSERT INTO medical_record (id, person_id, name, encryption_key_ref, created_at, updated_at)
       VALUES ('mr-1', 'p-1', 'Tudor', 'key', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
    );
    const doc = await documentsService.createDocument({
      type: 'analize' as any,
      expiry_date: '2026-09-10',
      person_id: 'p-1',
    });
    await remindersService.createMedicalReminder({
      documentId: doc.id,
      personId: 'p-1',
      label: 'Control',
      reminderDate: '2026-07-01',
    });
    await documentsService.deleteDocument(doc.id);
    const all = await db.getAllAsync<any>(`SELECT * FROM reminders WHERE document_id = ?`, [
      doc.id,
    ]);
    expect(all).toHaveLength(0);
  });
});

describe('backfillDocumentExpiryReminders', () => {
  beforeEach(async () => {
    await db.runAsync('DELETE FROM reminders');
    await db.runAsync('DELETE FROM documents');
  });

  it('creates derived reminders for documents with expiry_date', async () => {
    await db.runAsync(
      `INSERT OR IGNORE INTO vehicles (id, name, created_at) VALUES ('v1', 'Mașina', '2026-01-01T00:00:00Z')`
    );
    await db.runAsync(
      `INSERT INTO documents (id, type, expiry_date, vehicle_id, created_at)
       VALUES ('d1', 'rca', '2026-09-10', 'v1', '2026-01-01T00:00:00Z'),
              ('d2', 'itp', '2026-11-15', 'v1', '2026-01-01T00:00:00Z'),
              ('d3', 'note', NULL, NULL, '2026-01-01T00:00:00Z')`
    );

    const count = await remindersService.backfillDocumentExpiryReminders();
    expect(count).toBe(2);

    const all = await db.getAllAsync<any>(
      `SELECT * FROM reminders WHERE source_type = 'document_expiry' ORDER BY document_id`
    );
    expect(all).toHaveLength(2);
    expect(all.map((r: any) => r.document_id).sort()).toEqual(['d1', 'd2']);
  });

  it('is idempotent (second run inserts 0 rows)', async () => {
    await db.runAsync(
      `INSERT INTO documents (id, type, expiry_date, created_at)
       VALUES ('d1', 'rca', '2026-09-10', '2026-01-01T00:00:00Z')`
    );
    await remindersService.backfillDocumentExpiryReminders();
    const count = await remindersService.backfillDocumentExpiryReminders();
    expect(count).toBe(0);

    const all = await db.getAllAsync<any>(`SELECT * FROM reminders WHERE document_id = 'd1'`);
    expect(all).toHaveLength(1);
  });
});
