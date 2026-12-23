import React, { useEffect } from 'react';
import { Linking, Platform, StyleSheet } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { Tabs, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { INSURANCE_OFFER_ACTION, scheduleExpirationReminders } from '@/services/notifications';
import { on } from '@/services/events';
import { radius } from '@/theme/layout';

export default function TabLayout() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const lastResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    const reschedule = () => {
      scheduleExpirationReminders().catch(() => {});
    };
    reschedule();
    // Document șters, adăugat sau primit prin partajare, reminder ignorat: notificările deja
    // programate în iOS trebuie refăcute, altfel anunță un document care nu mai există.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(reschedule, 500);
    };
    const offs = [on('documents:changed', later), on('reminders:changed', later)];
    return () => {
      clearTimeout(timer);
      offs.forEach(off => off());
    };
  }, []);

  // Singurul handler pentru tap pe notificare (pornire la rece și din fundal).
  useEffect(() => {
    if (!lastResponse) return;
    const data = lastResponse.notification.request.content.data as
      | { documentId?: string; docType?: string; offerUrl?: string }
      | undefined;
    const wantsOffer = lastResponse.actionIdentifier === INSURANCE_OFFER_ACTION;
    if (wantsOffer && data?.docType === 'rca' && data.documentId) {
      router.push({
        pathname: '/oferta-rca',
        params: { documentId: data.documentId, placement: 'notificare' },
      });
    } else if (wantsOffer && data?.offerUrl) {
      Linking.openURL(data.offerUrl).catch(() => undefined);
    } else if (
      lastResponse.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER &&
      data?.documentId
    ) {
      // cross-tab-back-audit-ignore: tap pe notificare, fără ecran sursă
      router.push(`/(tabs)/documente/${data.documentId}`);
    }
  }, [lastResponse, router]);

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.tabIconSelected,
        tabBarInactiveTintColor: colors.tabIconDefault,
        headerShown: false,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopWidth: 0,
          paddingTop: 6,
          paddingBottom: insets.bottom,
          height: 54 + insets.bottom,
          ...Platform.select({
            ios: {
              shadowColor: '#000',
              shadowOffset: { width: 0, height: -3 },
              shadowOpacity: 0.06,
              shadowRadius: 10,
            },
            android: { elevation: 12 },
            default: {},
          }),
          borderTopLeftRadius: radius.xl,
          borderTopRightRadius: radius.xl,
        },
        tabBarLabelStyle: styles.tabLabel,
        tabBarItemStyle: styles.tabItem,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Acasă',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'house.fill', android: 'home', web: 'home' }}
              tintColor={color}
              size={24}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="entitati"
        listeners={() => ({
          tabPress: e => {
            e.preventDefault();
            router.navigate('/(tabs)/entitati');
          },
        })}
        options={{
          title: 'Entități',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'person.2.fill', android: 'people', web: 'people' }}
              tintColor={color}
              size={24}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="documente"
        listeners={() => ({
          tabPress: e => {
            e.preventDefault();
            router.navigate('/(tabs)/documente');
          },
        })}
        options={{
          title: 'Acte',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'doc.fill', android: 'description', web: 'description' }}
              tintColor={color}
              size={24}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: 'Asistent',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'message.fill', android: 'chat', web: 'chat' }}
              tintColor={color}
              size={24}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="expirari"
        options={{
          title: 'Expirări',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'calendar', android: 'event', web: 'event' }}
              tintColor={color}
              size={24}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="setari"
        options={{
          title: 'Setări',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'gearshape.fill', android: 'settings', web: 'settings' }}
              tintColor={color}
              size={24}
            />
          ),
        }}
      />
      <Tabs.Screen name="shared" options={{ href: null }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabLabel: { fontSize: 10, fontWeight: '600' },
  tabItem: { paddingTop: 2, paddingBottom: 0 },
});
