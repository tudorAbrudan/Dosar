/** Linkuri publice (suport, legal, store) – folosite în Setări, onboarding și notificări calendar. */

export const SITE_URL = 'https://tudorabrudan.github.io/Dosar';
export const SUPPORT_URL = `${SITE_URL}/support.html`;
export const PRIVACY_URL = `${SITE_URL}/legal/privacy_ro.html`;
export const AI_INFO_URL = `${SITE_URL}/index.html#asistent-ai`;
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.ax.documente';
export const APP_STORE_URL = 'https://apps.apple.com/ro/app/dosar-acte-documente/id6760576986';
/** Comparator de asigurări recomandat la reînnoire — linkurile se compun în `services/insuranceOffers.ts`. */
export const ASIGRA_URL = (__DEV__ && process.env.EXPO_PUBLIC_ASIGRA_URL) || 'https://asigra.ro';
