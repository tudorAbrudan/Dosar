import * as Notifications from 'expo-notifications';
import {
  planExpirationReminders,
  reminderOffsets,
  scheduleExpirationReminders,
} from '@/services/notifications';
import * as documents from '@/services/documents';
import * as reminders from '@/services/reminders';
import * as customTypes from '@/services/customTypes';
import * as settings from '@/services/settings';
import type { Document, DocumentType } from '@/types';

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationCategoryAsync: jest.fn(async () => undefined),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  scheduleNotificationAsync: jest.fn(async () => 'id'),
  cancelAllScheduledNotificationsAsync: jest.fn(async () => undefined),
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));

const NOW = new Date(2026, 11, 22, 14, 0);
const doc = (id: string, type: DocumentType, expiry?: string, over: Partial<Document> = {}) =>
  ({ id, type, expiry_date: expiry, ...over }) as Document;
const plan = (docs: Document[], days = 7, now = NOW) =>
  planExpirationReminders(docs, days, now).map(p => [
    p.identifier,
    p.date.toLocaleString('sv-SE').slice(0, 16),
  ]);

describe('planExpirationReminders', () => {
  // Regresie 2026-12-22: se luau doar documentele care expiră în N zile, iar notificarea
  // cade cu N zile înainte — deci mereu în trecut.
  it('programează un document care expiră peste mai mult de N zile', () => {
    expect(plan([doc('a', 'itp', '2027-03-10')])).toEqual([['expiry-a-7', '2027-03-03 09:00']]);
  });

  it('nu programează în trecut, nici azi după ora 9', () => {
    expect(plan([doc('a', 'itp', '2026-12-25'), doc('b', 'itp', '2026-12-29')])).toEqual([]);
    expect(plan([doc('b', 'itp', '2026-12-29')], 7, new Date(2026, 11, 22, 8))).toEqual([
      ['expiry-b-7', '2026-12-22 09:00'],
    ]);
  });

  it('la asigurări anunță de două ori', () => {
    expect(reminderOffsets('rca', 7)).toEqual([7, 30]);
    expect(reminderOffsets('casco', 30)).toEqual([30, 7]);
    expect(reminderOffsets('itp', 7)).toEqual([7]);
    expect(plan([doc('r', 'rca', '2027-02-15')])).toEqual([
      ['expiry-r-30', '2027-01-16 09:00'],
      ['expiry-r-7', '2027-02-08 09:00'],
    ]);
  });

  it('polița deja reînnoită pentru aceeași mașină nu mai anunță', () => {
    const old = doc('old', 'rca', '2027-01-31', { vehicle_id: 'v1' });
    const renewed = doc('new', 'rca', '2028-01-31', { vehicle_id: 'v1' });
    const other = doc('other', 'rca', '2028-01-31', { vehicle_id: 'v2' });
    expect(plan([old, renewed]).map(p => p[0])).toEqual(['expiry-new-30', 'expiry-new-7']);
    expect(plan([old, other]).map(p => p[0])).toContain('expiry-old-7');
  });

  it('recunoaște reînnoirea și la documentele primite prin partajare (doar junction)', () => {
    const link = { entity_links: [{ entityType: 'vehicle' as const, entityId: 'v1' }] };
    const old = doc('old', 'rca', '2027-01-31', link);
    const renewed = doc('new', 'rca', '2028-01-31', link);
    expect(plan([old, renewed]).map(p => p[0])).toEqual(['expiry-new-30', 'expiry-new-7']);
  });

  it('păstrează cele mai apropiate 60 (iOS acceptă 64)', () => {
    const docs = Array.from({ length: 100 }, (_, i) =>
      doc(`d${i}`, 'itp', new Date(Date.UTC(2027, 1, 1 + (99 - i))).toISOString().slice(0, 10))
    );
    const planned = planExpirationReminders(docs, 7, NOW);
    expect(planned).toHaveLength(60);
    expect(planned[0].doc.id).toBe('d99');
  });

  it('ignoră documentele fără dată sau cu dată invalidă', () => {
    expect(plan([doc('a', 'itp'), doc('b', 'itp', 'necunoscut')])).toEqual([]);
  });
});

describe('scheduleExpirationReminders', () => {
  const schedule = Notifications.scheduleNotificationAsync as jest.Mock;
  const cancel = Notifications.cancelAllScheduledNotificationsAsync as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.spyOn(settings, 'getPushEnabled').mockResolvedValue(true);
    jest.spyOn(settings, 'getNotificationDays').mockResolvedValue(7);
    jest.spyOn(customTypes, 'getCustomTypes').mockResolvedValue([]);
    jest.spyOn(reminders, 'getDismissedExpiryDocumentIds').mockResolvedValue(new Set(['x']));
    jest
      .spyOn(documents, 'getDocumentsWithLinks')
      .mockResolvedValue([doc('r', 'rca', '2027-02-15'), doc('x', 'itp', '2027-02-15')]);
  });
  afterEach(() => jest.useRealTimers());

  it('trimite documentul și tipul, ca butonul să deschidă oferta; sare peste cele ignorate', async () => {
    await scheduleExpirationReminders();
    expect(schedule).toHaveBeenCalledTimes(2);
    const { content } = schedule.mock.calls[0][0];
    expect(content.body).toBe('RCA expiră pe 15.02.2027. Compară oferte RCA pe asigra.ro');
    expect(content.data).toMatchObject({ documentId: 'r', docType: 'rca' });
  });

  it('apelurile suprapuse nu își anulează notificările', async () => {
    const order: string[] = [];
    cancel.mockImplementation(async () => void order.push('cancel'));
    schedule.mockImplementation(async () => void order.push('add'));
    await Promise.all([scheduleExpirationReminders(), scheduleExpirationReminders()]);
    expect(order).toEqual(['cancel', 'add', 'add', 'cancel', 'add', 'add']);
  });
});
