import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as settings from './settings';
import { getDocumentsWithLinks } from './documents';
import { getCustomTypes } from './customTypes';
import { getDismissedExpiryDocumentIds } from './reminders';
import { getInsuranceOffer, getInsuranceOfferUrl } from './insuranceOffers';
import { formatIsoDateRo } from './vehicleStatus';
import { getDocumentLabel } from '@/types';
import type { Document } from '@/types';

const NOTIF_CHANNEL_ID = 'expirari';

/** Categoria notificărilor de asigurare: buton „Compară oferte" lângă tap-ul pe document. */
export const INSURANCE_NOTIF_CATEGORY = 'insurance_expiry';
export const INSURANCE_OFFER_ACTION = 'insurance_offer';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

async function ensureChannel() {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(NOTIF_CHANNEL_ID, {
      name: 'Expirări documente',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
}

export type NotificationPermission = 'granted' | 'denied' | 'undetermined';

/**
 * Permisiunea de notificări. Android răspunde „denied” și înainte de prima întrebare; diferența
 * e în `canAskAgain`. „denied” înseamnă aici că doar Setările telefonului o mai pot porni.
 */
export async function getNotificationPermission(): Promise<NotificationPermission> {
  const { status, canAskAgain } = await Notifications.getPermissionsAsync();
  if (status === 'granted') return 'granted';
  return status === 'denied' && !canAskAgain ? 'denied' : 'undetermined';
}

export async function requestNotificationPermission(): Promise<boolean> {
  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') return true;
  // Android 13+: întrebarea de sistem nu apare cât timp nu există niciun canal.
  await ensureChannel();
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

/** iOS păstrează cel mult 64 de notificări locale programate; restul se aruncă tăcut. */
const MAX_SCHEDULED = 60;
const REMINDER_HOUR = 9;
/** A doua avertizare la asigurări, ca să existe timp de comparat oferte. */
const INSURANCE_EARLY_DAYS = 30;
const INSURANCE_LATE_DAYS = 7;

export interface PlannedReminder {
  identifier: string;
  doc: Document;
  date: Date;
}

/**
 * Cu câte zile înainte anunțăm: zilele din Setări, iar la asigurări încă o dată
 * (la 30 de zile sau, dacă userul a ales deja 30+, la 7).
 */
export function reminderOffsets(type: Document['type'], days: number): number[] {
  if (!getInsuranceOffer(type)) return [days];
  return [days, days < INSURANCE_EARLY_DAYS ? INSURANCE_EARLY_DAYS : INSURANCE_LATE_DAYS];
}

/** Aceeași asigurare, pentru același bun, cu expirare mai târzie = polița e deja reînnoită. */
function isRenewed(doc: Document, docs: Document[]): boolean {
  if (!getInsuranceOffer(doc.type)) return false;
  const assets = insuredAssets(doc);
  return docs.some(
    other =>
      other.type === doc.type &&
      other.id !== doc.id &&
      !!other.expiry_date &&
      other.expiry_date > doc.expiry_date! &&
      insuredAssets(other).some(a => assets.includes(a))
  );
}

/** Mașinile și proprietățile documentului: coloanele legacy și junction-ul (documente partajate). */
function insuredAssets(doc: Document): string[] {
  return [
    doc.vehicle_id,
    doc.property_id,
    ...(doc.entity_links ?? [])
      .filter(l => l.entityType === 'vehicle' || l.entityType === 'property')
      .map(l => l.entityId),
  ].filter((id): id is string => !!id);
}

/**
 * Pură: ce notificări trebuie programate acum, cele mai apropiate întâi. Se uită la
 * TOATE documentele care expiră de azi înainte, nu doar la cele din fereastra de N zile:
 * pentru acelea momentul notificării a trecut deja (regresia găsită 2026-12-22 — nu se
 * programa aproape nimic).
 */
export function planExpirationReminders(
  docs: Document[],
  days: number,
  now: Date
): PlannedReminder[] {
  const planned: PlannedReminder[] = [];
  for (const doc of docs) {
    const parts = doc.expiry_date?.split('-').map(Number);
    if (!parts || parts.length !== 3 || parts.some(n => !Number.isInteger(n))) continue;
    if (isRenewed(doc, docs)) continue;
    const [year, month, day] = parts;
    for (const offset of reminderOffsets(doc.type, days)) {
      const date = new Date(year, month - 1, day - offset, REMINDER_HOUR);
      if (date > now) planned.push({ identifier: `expiry-${doc.id}-${offset}`, doc, date });
    }
  }
  return planned.sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, MAX_SCHEDULED);
}

let queue: Promise<void> = Promise.resolve();

/**
 * Programează notificări locale pentru documentele care urmează să expire, la ora 9:00,
 * cu numărul de zile din Setări înainte. Reprogramează tot la fiecare apel (pornire,
 * salvare de document, schimbare în Setări).
 *
 * Apelurile rulează pe rând: două suprapuse și-ar anula reciproc notificările.
 */
export function scheduleExpirationReminders(): Promise<void> {
  const run = queue.then(rescheduleAll);
  queue = run.catch(() => undefined);
  return run;
}

async function rescheduleAll(): Promise<void> {
  const pushEnabled = await settings.getPushEnabled();
  if (!pushEnabled) {
    await Notifications.cancelAllScheduledNotificationsAsync();
    return;
  }

  const granted = await requestNotificationPermission();
  if (!granted) return;

  await ensureChannel();
  await Notifications.setNotificationCategoryAsync(INSURANCE_NOTIF_CATEGORY, [
    {
      identifier: INSURANCE_OFFER_ACTION,
      buttonTitle: 'Compară oferte',
      options: { opensAppToForeground: true },
    },
  ]);

  const [days, allDocs, customTypes, dismissedIds] = await Promise.all([
    settings.getNotificationDays(),
    getDocumentsWithLinks(),
    getCustomTypes(),
    getDismissedExpiryDocumentIds(),
  ]);
  // Reminder dismissed în tabul Expirări = userul a rezolvat/ignorat expirarea;
  // nu mai programăm nici notificarea locală pentru acel document.
  const docs = allDocs.filter(d => !dismissedIds.has(d.id));
  const planned = planExpirationReminders(docs, days, new Date());

  await Notifications.cancelAllScheduledNotificationsAsync();

  for (const { identifier, doc, date } of planned) {
    const offer = getInsuranceOffer(doc.type);
    const offerUrl = getInsuranceOfferUrl(doc.type, 'notificare');
    const docLabel = getDocumentLabel(doc, customTypes);
    const expiry = formatIsoDateRo(doc.expiry_date!);

    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title: offer ? 'Asigurarea expiră curând' : 'Document expiră curând',
        body: offer
          ? `${docLabel} expiră pe ${expiry}. Compară oferte ${offer.product} pe asigra.ro`
          : `${docLabel} expiră pe ${expiry}`,
        // Tap pe notificare → documentul; butonul „Compară oferte" → ecranul de ofertă
        // (RCA) sau offerUrl.
        data: {
          documentId: doc.id,
          docType: doc.type,
          screen: 'documente',
          ...(offerUrl ? { offerUrl } : {}),
        },
        ...(offerUrl ? { categoryIdentifier: INSURANCE_NOTIF_CATEGORY } : {}),
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date,
        channelId: NOTIF_CHANNEL_ID,
      },
    });
  }
}
